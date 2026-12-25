"""Writes the Guitar Pro 3, 4 and 5 fixtures next to this script.

The tune is made up for these tests. PyGuitarPro 0.11 writes the files:

    pip install PyGuitarPro==0.11
    python make_guitar_pro.py
"""

from pathlib import Path

import guitarpro as gp
from guitarpro import models as m

# Name, General MIDI program, open strings from string 1, then (string, fret) for each quarter note.
TRACKS = [
    ("Lead", 27, [64, 59, 55, 50, 45, 38], [(3, 5), (2, 7), (2, 5), (4, 7)]),
    ("Low end", 33, [43, 38, 33, 28], [(4, 0), (4, 3), (3, 0), (3, 2)]),
]

def song():
    s = gp.Song(title="Two Bar Walk", artist="Riffbook Tests", tempo=96)
    s.tracks = []
    s.measureHeaders = [m.MeasureHeader(number=1, start=960), m.MeasureHeader(number=2, start=960 * 5)]
    for i, (name, program, tuning, notes) in enumerate(TRACKS):
        t = m.Track(s, number=i + 1, name=name, strings=[m.GuitarString(n + 1, v) for n, v in enumerate(tuning)], measures=[])
        t.channel = m.MidiChannel(channel=i * 2, effectChannel=i * 2 + 1, instrument=program)
        for h in s.measureHeaders:
            me = m.Measure(t, h)
            v = me.voices[0]
            for string, fret in notes:
                b = m.Beat(v, duration=m.Duration(4), status=m.BeatStatus.normal)
                b.notes.append(m.Note(b, value=fret, string=string, type=m.NoteType.normal))
                v.beats.append(b)
            t.measures.append(me)
        s.tracks.append(t)
    return s

for ext, v in (("gp3", (3, 0, 0)), ("gp4", (4, 0, 6)), ("gp5", (5, 1, 0))):
    gp.write(song(), str(Path(__file__).with_name(f"two-bar-walk.{ext}")), version=v)
