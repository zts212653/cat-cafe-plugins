#!/usr/bin/env python3
"""add-held.py <pack dir> <sliced held pack dir>: puts the held-* clips behind everything else in a cat's pack. No frame number moves; run again, it replaces its own."""
import json, os, shutil, sys
def add(T, H):
    w, h = (json.load(open(d + '/world.json', encoding='utf-8')) for d in (T, H))
    for k in ('scale', 'refx', 'ground'): assert w[k] == h[k], f'{k}: {w[k]} / {h[k]}'
    mine = [i for n, c in w['clips'].items() if n.startswith('held-') for i in c['frames']]
    if mine:   # his held clips of last time
        cut, sheets = min(mine), [i for i, a in enumerate(w['atlases']) if a.startswith('c-held-')]
        assert sorted(mine) == list(range(cut, len(w['frames']))) and sheets == list(range(sheets[0], len(w['atlases']))), 'held clips are not the last ones'
        w['frames'], w['atlases'], w['clips'] = w['frames'][:cut], w['atlases'][:sheets[0]], {n: c for n, c in w['clips'].items() if not n.startswith('held-')}
    F, A = len(w['frames']), len(w['atlases'])
    assert h['atlases'][0] == 'core-base.webp' and all(f[6] for f in h['frames'])   # the slicer's empty first sheet stays behind
    for a in h['atlases'][1:]: shutil.copyfile(f'{H}/{a}', f'{T}/{a}'); w['atlases'].append(a)
    w['frames'] += [f[:6] + [f[6] - 1 + A] for f in h['frames']]
    for n, c in h['clips'].items(): w['clips'][n] = dict(c, frames=[i + F for i in c['frames']])
    w['held'] = {k: h[k] for k in ('hang', 'over', 'head', 'nape')}
    json.dump(w, open(T + '/world.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); print(T, F, '->', len(w['frames']), 'frames', A, '->', len(w['atlases']), 'sheets')
if __name__ == '__main__': add(*sys.argv[1:3])
