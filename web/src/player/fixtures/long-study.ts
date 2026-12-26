// A long file for tests and for the page that shows the screen by itself: one
// guitar part of as many bars as asked for, written out as alphaTex. The bars
// are a few self-written shapes moved up and down the neck.
const SHAPES = [
  (fret: number) => `:8 ${fret}.6 ${fret + 2}.5 ${fret + 2}.4 ${fret + 2}.5 ${fret}.6 ${fret + 2}.5 ${fret + 4}.4 ${fret + 2}.5`,
  (fret: number) => `:4 (${fret}.6 ${fret + 2}.5 ${fret + 2}.4) r :8 ${fret + 2}.4 ${fret + 4}.4 :4 ${fret + 2}.5`,
  (fret: number) => `:16 ${fret}.3 ${fret + 2}.3 ${fret}.2 ${fret + 3}.2 ${fret}.1 ${fret + 3}.1 ${fret}.2 ${fret + 3}.2 :2 ${fret + 2}.3`,
  () => 'r.1',
  (fret: number) => `:2 (${fret}.5 ${fret + 2}.4 ${fret + 2}.3 ${fret + 1}.2) :4 ${fret}.5 ${fret + 3}.6`,
];

export function longStudy(bars: number) {
  const lines = Array.from({ length: bars }, (_, i) => SHAPES[i % SHAPES.length]((i * 3) % 8));
  return `\\title "Long Study"
\\artist "Riffbook fixtures"
\\tempo 110
\\track "Guitar" "Gtr."
\\staff {score tabs}
\\tuning (E4 B3 G3 D3 A2 E2)
${lines.join(' |\n')} |
`;
}
