// The score circles and the picture people share. Two circles, "You" and them, overlap as
// much as the score. The colour comes from the score, never from the brand colours.
export const BANDS = [
  { min: 90, bg: '#a0e2ab', you: '#e7feea', them: '#267f47', deep: '#022b15', light: '#e7feea', themInk: '#e7feea', ink: '#022b15', lines: ['Send us a wedding', 'invite, okay?'] },
  { min: 75, bg: '#ceadeb', you: '#f8f0ff', them: '#8148b6', deep: '#21053e', light: '#f8f0ff', themInk: '#f8f0ff', ink: '#21053e', lines: ['Act surprised when', 'it works out.'] },
  { min: 50, bg: '#fdf0ac', you: '#f0cba2', them: '#e39b53', deep: '#472a0e', light: '#fdf6d0', themInk: '#472a0e', ink: '#472a0e', lines: ['“Just friends.”', 'Sure you are.'] },
  { min: 25, bg: '#fd8e88', you: '#ffefee', them: '#ac2627', deep: '#300204', light: '#ffefee', themInk: '#ffefee', ink: '#300204', lines: ['Well, you both', 'like breathing.'] },
  { min: 0, bg: '#262626', you: '#e6e6e6', them: '#8f8f8f', deep: '#080808', light: '#f2f2f2', themInk: '#080808', ink: '#f2f2f2', lines: ['Love does', 'not live here.'] },
];
export const bandFor = (score) => BANDS.find((b) => score >= b.min) || BANDS[BANDS.length - 1];

const R = 128;
// How far each circle sits from the middle, and how tall the overlap is.
function geometry(score) {
  const q = 0.6 + (0.37 * score) / 100;
  const off = R * (1 - q);
  return { off, high: Math.sqrt(R * R - off * off), size: Math.min(score > 99 ? 78 : 92, 2 * R * q * 0.42) };
}
const lens = (cx, cy, high) => `M${cx} ${cy - high}A${R} ${R} 0 0 1 ${cx} ${cy + high}A${R} ${R} 0 0 1 ${cx} ${cy - high}Z`;
const pillWidth = (label) => Math.max(43, [...label].length * 6.6 + 21);
const pills = (score, them) => {
  const { off } = geometry(score);
  return [['You', -off - 106, -82, 'you', 'deep'], [them, off + 106, 80, 'them', 'themInk']];
};

// `them` must already be safe to put in HTML.
export function vennSvg(score, them = 'Them') {
  const b = bandFor(score);
  const { off, high, size } = geometry(score);
  const pill = ([label, x, y, fill, ink]) => {
    const w = pillWidth(label.replace(/&[^;]+;/g, '?'));
    return `<g><rect x="${x - w / 2 - 3}" y="${y - 14.5}" width="${w + 6}" height="29" rx="14.5" fill="${b.bg}"/><rect x="${x - w / 2}" y="${y - 11.5}" width="${w}" height="23" rx="11.5" fill="${b[fill]}"/><text class="venn-pill" x="${x}" y="${y + 4}" fill="${b[ink]}">${label}</text></g>`;
  };
  const [you, other] = pills(score, them);
  return `<svg class="venn" viewBox="-186 -132 372 264" role="img" aria-label="${score}% compatible">
    <g class="venn-you"><circle cx="${-off}" r="${R}" fill="${b.you}"/></g><g class="venn-them"><circle cx="${off}" r="${R}" fill="${b.them}"/></g>
    <g class="venn-both"><path d="${lens(0, 0, high)}" fill="${b.deep}"/><text class="venn-score" x="-3" y="${size * 0.27}" font-size="${size}" fill="${b.light}">${score}%</text><text class="venn-word" x="0" y="${size * 0.27 + 22}" fill="${b.light}">compatible</text></g>
    ${pill(you)}${pill(other)}</svg>`;
}

let logoPaths = null;
async function loadLogo() {
  if (!logoPaths) {
    const text = await (await fetch('/img/logo.svg')).text();
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    logoPaths = [...doc.querySelectorAll('path')].map((p) => ({ path: new Path2D(p.getAttribute('d')), rule: p.getAttribute('fill-rule') || 'nonzero' }));
  }
  return logoPaths;
}

// The shared picture: 3:4, 1080 x 1440. It never names the other person.
export async function drawScoreCard(score) {
  const b = bandFor(score);
  const { off, high, size } = geometry(score);
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 1440;
  const x = c.getContext('2d');
  const serif = '"Montagu Slab", Georgia, serif';
  const sans = '"Google Sans Flex", system-ui, sans-serif';
  const [logo] = await Promise.all([
    loadLogo().catch(() => []),
    Promise.race([
      Promise.all([document.fonts.load(`500 92px ${serif}`), document.fonts.load(`600 11px ${sans}`)]).catch(() => {}),
      new Promise((r) => { setTimeout(r, 2500); }),
    ]),
  ]);
  x.scale(1080 / 390, 1080 / 390); // drawn on a 390 x 520 card
  x.fillStyle = b.bg;
  x.fillRect(0, 0, 390, 520);

  x.save();
  x.translate(117, 34);
  x.scale(156 / 657, 156 / 657);
  x.fillStyle = b.ink;
  logo.forEach((p) => x.fill(p.path, p.rule));
  x.restore();

  const text = (t, px, py, font, fill, spacing = 0) => {
    x.font = font;
    x.fillStyle = fill;
    if ('letterSpacing' in x) x.letterSpacing = `${spacing}px`;
    x.fillText(t, px, py);
  };
  const circle = (cx, fill) => { x.fillStyle = fill; x.beginPath(); x.arc(cx, 0, R, 0, Math.PI * 2); x.fill(); };
  x.textAlign = 'center';
  x.save();
  x.translate(196, 231.5);
  circle(-off, b.you);
  circle(off, b.them);
  x.fillStyle = b.deep;
  x.fill(new Path2D(lens(0, 0, high)));
  text(`${score}%`, -3, size * 0.27, `500 ${size}px ${serif}`, b.light, -0.05 * size);
  text('compatible', 0, size * 0.27 + 22, `500 13px ${serif}`, b.light);
  pills(score, 'Them').forEach(([label, px, py, fill, ink]) => {
    const w = pillWidth(label);
    const box = (grow, f) => {
      const h = 23 + grow * 2;
      const r = h / 2;
      x.fillStyle = f;
      x.beginPath();
      x.arc(px - w / 2 - grow + r, py, r, Math.PI / 2, -Math.PI / 2);
      x.arc(px + w / 2 + grow - r, py, r, -Math.PI / 2, Math.PI / 2);
      x.fill();
    };
    box(3, b.bg);
    box(0, b[fill]);
    text(label, px, py + 4, `600 11px ${sans}`, b[ink]);
  });
  x.restore();
  b.lines.forEach((l, i) => text(l, 195, 412 + i * 35, `500 32.5px ${serif}`, b.ink, -1.6));
  text('compatiblequiz.com', 195, 491, `500 14.5px ${sans}`, b.ink);

  return new Promise((resolve, reject) => {
    c.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no image'))), 'image/png');
  });
}
