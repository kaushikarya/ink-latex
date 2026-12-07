// GoodNotes-style page templates, drawn in page units (1000 x 1414, A4 ratio).
export const PW = 1000, PH = 1414;

export const PAPERS = {
  white: { bg: '#ffffff', line: '#cdd5e0', fine: '#e6ebf2', dot: '#b4bdca', margin: '#ffbf91', label: '#8593a8' },
  ivory: { bg: '#fbf7f0', line: '#d9cfbf', fine: '#ece5d8', dot: '#c6bba8', margin: '#ffbf91', label: '#a3957f' },
  slate: { bg: '#0b192c', line: '#22406a', fine: '#132842', dot: '#2c4c76', margin: '#8a3d12', label: '#5f7799' }
};

export const TEMPLATES = [
  { id: 'blank', name: 'Blank' },
  { id: 'ruled', name: 'Ruled' },
  { id: 'narrow', name: 'Narrow ruled' },
  { id: 'cornell', name: 'Cornell' },
  { id: 'lecture', name: 'Lecture' },
  { id: 'squared', name: 'Squared' },
  { id: 'dotted', name: 'Dotted' },
  { id: 'graph', name: 'Graph' }
];

function hlines(c, y0, y1, step, x0 = 0, x1 = PW) {
  c.beginPath();
  for (let y = y0; y <= y1 + 0.1; y += step) { c.moveTo(x0, Math.round(y) + 0.5); c.lineTo(x1, Math.round(y) + 0.5); }
  c.stroke();
}
function grid(c, step, w) {
  c.lineWidth = w * K; c.beginPath();
  for (let x = step; x < PW; x += step) { c.moveTo(x, 0); c.lineTo(x, H); }
  for (let y = step; y < H; y += step) { c.moveTo(0, y); c.lineTo(PW, y); }
  c.stroke();
}
function label(c, P, text, x, y) {
  c.fillStyle = P.label; c.font = '600 15px -apple-system, "SF Pro Text", Helvetica, Arial, sans-serif'; c.fillText(text, x, y);
}

// draw the template onto a context already scaled to page units
let K = 1, H = PH;
export function drawTemplate(c, tpl, paper = 'white', k = 1, h = PH) {
  K = k; H = h;
  const P = PAPERS[paper] || PAPERS.white;
  c.save();
  c.fillStyle = P.bg; c.fillRect(0, 0, PW, H);
  c.strokeStyle = P.line; c.lineWidth = 1.3 * K;
  switch (tpl) {
    case 'ruled':
      hlines(c, 150, H - 50, 34);
      c.strokeStyle = P.margin; c.lineWidth = 1.6 * K; c.beginPath(); c.moveTo(118, 0); c.lineTo(118, H); c.stroke();
      break;
    case 'narrow':
      hlines(c, 120, H - 40, 27);
      c.strokeStyle = P.margin; c.lineWidth = 1.6 * K; c.beginPath(); c.moveTo(100, 0); c.lineTo(100, H); c.stroke();
      break;
    case 'cornell': {
      c.strokeStyle = P.fine; c.lineWidth = 1.1 * K; hlines(c, 184, 1110, 34, 300, PW);
      c.strokeStyle = P.line; c.lineWidth = 2 * K;
      c.beginPath(); c.moveTo(0, 150); c.lineTo(PW, 150); c.moveTo(300, 150); c.lineTo(300, 1150); c.moveTo(0, 1150); c.lineTo(PW, 1150); c.stroke();
      label(c, P, 'TOPIC', 40, 56); label(c, P, 'CUES', 40, 190); label(c, P, 'NOTES', 330, 190); label(c, P, 'SUMMARY', 40, 1190);
      break;
    }
    case 'lecture': {
      c.lineWidth = 2 * K; c.beginPath(); c.moveTo(0, 190); c.lineTo(PW, 190); c.stroke();
      c.lineWidth = 1.3 * K; c.beginPath(); c.moveTo(150, 92); c.lineTo(620, 92); c.moveTo(730, 92); c.lineTo(950, 92); c.moveTo(150, 150); c.lineTo(950, 150); c.stroke();
      label(c, P, 'TOPIC', 50, 88); label(c, P, 'DATE', 668, 88); label(c, P, 'COURSE', 50, 146);
      c.strokeStyle = P.line; hlines(c, 250, H - 50, 34);
      break;
    }
    case 'squared': c.strokeStyle = P.fine; grid(c, 28, 1.2); break;
    case 'graph':
      c.strokeStyle = P.fine; grid(c, 12.5, .8);
      c.strokeStyle = P.line; grid(c, 62.5, 1.2);
      break;
    case 'dotted': {
      c.fillStyle = P.dot;
      for (let y = 28; y < H; y += 28) for (let x = 28; x < PW; x += 28) { c.beginPath(); c.arc(x, y, 1.7 * Math.sqrt(K), 0, 7); c.fill(); }
      break;
    }
  }
  c.restore();
}

// small preview for the template picker
export function thumb(tpl, paper) {
  const cv = document.createElement('canvas'), d = 2, w = 56 * d, h = Math.round(79 * d);
  cv.width = w; cv.height = h; const c = cv.getContext('2d'); c.scale(w / PW, h / PH); drawTemplate(c, tpl, paper, 7); return cv;
}
