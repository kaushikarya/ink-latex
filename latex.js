// Turning recognised lines into a LaTeX document or Beamer slides, plus a matching on-screen preview.

export const DEFAULT_STYLE = {
  format: 'doc', font: 'cm', size: '11', margin: 'normal', paper: 'a4', spacing: '1.15',
  theme: 'metropolis', aspect: '169', align: 'center', mode: 'auto',
  numbered: false, titleBlock: true, pageBreaks: false, bullets: true, author: '', tone: 'light'
};

/* ---------- cleaning recogniser output ---------- */
export function tidyMath(s) {
  s = String(s || '').replace(/~/g, ' ').replace(/\\!/g, '').trim();
  const t = s.split(/\s+/); let o = '';
  for (let i = 0; i < t.length; i++) { o += t[i]; const n = t[i + 1]; if (n && t[i][0] === '\\' && /^[A-Za-z]/.test(t[i].slice(1)) && /^[A-Za-z0-9]/.test(n)) o += ' '; }
  return o.replace(/([_^])\{([A-Za-z0-9])\}/g, '$1$2');
}
export function cleanText(s) { return String(s || '').replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim(); }

// Does the maths reader's output look like it was actually words?
export function looksLikeText(tex, aspect = 1) {
  const t = tex.replace(/\\(mathrm|text|mathit|mathbf|operatorname)\s*\{([^}]*)\}/g, '$2').replace(/\\(qquad|quad|,|;)/g, ' ');
  if (/\\(frac|int|sum|sqrt|lim|prod|partial|infty|cdot|times|leq?|geq?|neq|approx|alpha|beta|gamma|Delta|delta|pi|sigma|mu|lambda|theta|rightarrow|Rightarrow|to)\b/.test(t)) return false;
  if (/[=<>^_]/.test(t)) return false;
  const letters = (t.match(/[A-Za-z]/g) || []).length;
  const other = (t.match(/[0-9+\-*/()[\]|]/g) || []).length;
  if (letters >= 6 && letters >= 3 * other) return true;
  return aspect > 5 && letters >= 4 && other <= 1;
}

/* ---------- LaTeX source ---------- */
const esc = s => s.replace(/[\\{}$&#^_%~]/g, c => ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' })[c] || '\\' + c);
const MARGIN = { narrow: '1.5cm', normal: '2.5cm', wide: '3.5cm' };
const FONT_PKG = {
  cm: ['\\usepackage{lmodern}', '\\usepackage{amssymb}'],
  times: ['\\usepackage{newtxtext,newtxmath}'],
  palatino: ['\\usepackage{newpxtext,newpxmath}'],
  charter: ['\\usepackage[charter]{mathdesign}'],
  sans: ['\\usepackage[scaled]{helvet}', '\\renewcommand{\\familydefault}{\\sfdefault}', '\\usepackage{sfmath}', '\\usepackage{amssymb}']
};

function mathBlock(tex, st, slides) {
  if (st.numbered) return ['\\begin{equation}', '  ' + tex, '\\end{equation}'];
  if (slides && st.align === 'left') return ['\\par\\noindent$\\displaystyle ' + tex + '$\\par'];
  return ['\\[', '  ' + tex, '\\]'];
}
const ready = lines => lines.filter(l => l.kind === 'math' || l.kind === 'text').filter(l => (l.value || '').trim());

export function buildTex(pages, st, title) {
  return st.format === 'slides' ? buildSlides(pages, st, title) : buildDoc(pages, st, title);
}

function buildDoc(pages, st, title) {
  const opts = [st.size + 'pt', st.paper === 'letter' ? 'letterpaper' : 'a4paper']; if (st.align === 'left') opts.push('fleqn');
  const o = [`\\documentclass[${opts.join(',')}]{article}`, '\\usepackage[T1]{fontenc}', '\\usepackage[utf8]{inputenc}', '\\usepackage{amsmath}', ...FONT_PKG[st.font],
    `\\usepackage[${st.paper === 'letter' ? 'letterpaper' : 'a4paper'},margin=${MARGIN[st.margin]}]{geometry}`];
  if (st.spacing !== '1') o.push('\\usepackage{setspace}', `\\setstretch{${st.spacing}}`);
  if (st.tone === 'dark') o.push('\\usepackage{xcolor}', '\\pagecolor[HTML]{0B192C}');
  o.push('\\setlength{\\parindent}{0pt}', '\\setlength{\\parskip}{0.6em}', '');
  if (st.titleBlock) o.push(`\\title{${esc(title || 'Notes')}}`, `\\author{${esc(st.author || '')}}`, '\\date{\\today}', '');
  o.push('\\begin{document}', '');
  if (st.tone === 'dark') o.push('\\color[HTML]{EEF2F8}', '');
  if (st.titleBlock) o.push('\\maketitle', '');
  pages.forEach((lines, pi) => {
    o.push(`% ---------- Page ${pi + 1} ----------`);
    const ls = ready(lines);
    if (!ls.length) o.push('% (nothing written)');
    for (const l of ls) { if (l.kind === 'math') o.push(...mathBlock(l.value, st)); else o.push(esc(l.value), ''); }
    if (pi < pages.length - 1) o.push(st.pageBreaks ? '\\newpage' : '\\medskip', '');
  });
  o.push('', '\\end{document}', '');
  return o.join('\n');
}

function frameParts(lines, pi) {
  const ls = ready(lines);
  let head = `Page ${pi + 1}`;
  if (ls[0] && ls[0].kind === 'text' && ls[0].value.length <= 60) head = ls.shift().value;
  return { head, ls };
}
function buildSlides(pages, st, title) {
  const theme = st.theme === 'plain' ? 'default' : st.theme;
  const o = [`\\documentclass[${st.size}pt,aspectratio=${st.aspect}]{beamer}`, `\\usetheme{${theme}}`, '\\setbeamertemplate{navigation symbols}{}'];
  if (st.theme === 'plain') o.push('\\setbeamercolor{structure}{fg=black}', '\\setbeamercolor{frametitle}{fg=black}');
  if (st.tone === 'dark') {
    if (st.theme === 'metropolis') o.push('\\metroset{background=dark}');
    else o.push('\\definecolor{pagebg}{HTML}{0B192C}', '\\definecolor{pagefg}{HTML}{EEF2F8}', '\\definecolor{headfg}{HTML}{' + (st.theme === 'plain' ? 'F2F2F5' : 'FF7A26') + '}', '\\setbeamercolor{background canvas}{bg=pagebg}', '\\setbeamercolor{normal text}{fg=pagefg}', ...(st.theme === 'plain' ? ['\\setbeamercolor{structure}{fg=headfg}'] : []), ...(st.theme === 'Madrid' ? [] : ['\\setbeamercolor{frametitle}{fg=headfg}', '\\setbeamercolor{title}{fg=pagefg}']));
  }
  o.push('\\usepackage[T1]{fontenc}', '\\usepackage[utf8]{inputenc}');
  if (st.font !== 'sans') o.push('\\usefonttheme{serif}', '\\usefonttheme{professionalfonts}', ...FONT_PKG[st.font]);
  else o.push('\\usepackage{amssymb}');
  o.push('', `\\title{${esc(title || 'Notes')}}`, `\\author{${esc(st.author || '')}}`, '\\date{\\today}', '', '\\begin{document}', '');
  if (st.titleBlock) o.push('\\begin{frame}', '  \\titlepage', '\\end{frame}', '');
  pages.forEach((lines, pi) => {
    const { head, ls } = frameParts(lines, pi);
    if (!ls.length && head === `Page ${pi + 1}`) return;
    o.push(`\\begin{frame}${ls.length > 7 ? '[allowframebreaks]' : ''}{${esc(head)}}`);
    let inList = false;
    for (const l of ls) {
      if (l.kind === 'text' && st.bullets) { if (!inList) { o.push('  \\begin{itemize}'); inList = true; } o.push('    \\item ' + esc(l.value)); continue; }
      if (inList) { o.push('  \\end{itemize}'); inList = false; }
      if (l.kind === 'math') o.push(...mathBlock(l.value, st, true).map(x => '  ' + x)); else o.push('  ' + esc(l.value), '');
    }
    if (inList) o.push('  \\end{itemize}');
    o.push('\\end{frame}', '');
  });
  o.push('\\end{document}', '');
  return o.join('\n');
}

/* ---------- on-screen / print preview ---------- */
const FF = {
  cm: 'KaTeX_Main, "Latin Modern Roman", "Computer Modern Serif", serif',
  times: '"Times New Roman", Times, "Nimbus Roman", serif',
  palatino: 'Palatino, "Palatino Linotype", "Book Antiqua", "TeX Gyre Pagella", serif',
  charter: 'Charter, "Bitstream Charter", "Charis SIL", Georgia, serif',
  sans: '"Helvetica Neue", Helvetica, Arial, sans-serif'
};
const today = () => new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function mathHTML(tex, display = true) { try { return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: false }); } catch { return null; } }

export function renderPreview(root, pages, st, title, { onLine, widthPx } = {}) {
  root.textContent = '';
  const slides = st.format === 'slides';
  const avail = widthPx || Math.max(280, (root.parentElement || root).clientWidth - 40);
  const W = widthPx || Math.min(avail, slides ? 760 : 660);
  const pageWpt = slides ? (st.aspect === '169' ? 453.5 : 362.8) : (st.paper === 'letter' ? 612 : 595.3);
  const pageHpt = slides ? (st.aspect === '169' ? 255.1 : 272.1) : (st.paper === 'letter' ? 792 : 841.9);
  const k = W / pageWpt, fs = +st.size * k;
  const pad = slides ? 0 : ({ narrow: 1.5, normal: 2.5, wide: 3.5 }[st.margin] / 2.54 * 72) * k;
  const sheet = () => {
    const d = el('div', 'dpage' + (slides ? ` slide th-${st.theme}` : '') + (st.tone === 'dark' ? ' dark' : ''));
    Object.assign(d.style, { width: W + 'px', minHeight: (W * pageHpt / pageWpt) + 'px', aspectRatio: 'auto', fontFamily: FF[st.font], fontSize: fs + 'px', lineHeight: slides ? 1.3 : (1.25 * +st.spacing), padding: slides ? '0' : `${pad}px ${pad}px ${pad * .8}px`, boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' });
    if (slides && st.theme === 'metropolis') d.style.fontFamily = FF.sans;
    if (slides) d.style.height = (W * pageHpt / pageWpt) + 'px';
    root.append(d); return d;
  };
  let eq = 0;
  const line = (host, l, pi, li) => {
    const d = el('div', 'dl ' + (l.kind === 'wait' ? 'wait' : l.kind));
    if (l.kind === 'math') {
      if (st.align === 'left') d.classList.add('left');
      const h = mathHTML(l.value); if (h) d.innerHTML = h; else d.textContent = l.value;
      if (st.numbered) d.append(el('span', 'eqn', `(${++eq})`));
    } else if (l.kind === 'text') d.textContent = l.value;
    if (l.kind !== 'wait' && onLine) { d.append(el('span', 'kind', l.kind === 'math' ? 'Maths' : 'Text')); d.onclick = () => onLine(pi, li); }
    host.append(d); return d;
  };

  if (!slides) {
    let d = sheet(), pn = 1;
    const foot = p => p.append(el('div', 'pn', String(pn++)));
    if (st.titleBlock) { const t = el('div', 'dtitle'); t.append(el('h1', null, title || 'Notes')); if (st.author) t.append(el('p', null, st.author)); t.append(el('p', null, today())); d.append(t); }
    pages.forEach((lines, pi) => {
      if (pi > 0 && st.pageBreaks) { foot(d); d = sheet(); }
      else if (pi > 0) { const gap = el('div'); gap.style.height = '.8em'; d.append(gap); }
      const vis = lines.filter(l => l.kind === 'wait' || (l.value || '').trim());
      if (!vis.length && st.pageBreaks) d.append(el('p', 'dempty', 'Nothing written on this page'));
      lines.forEach((l, li) => { if (l.kind === 'wait' || (l.value || '').trim()) line(d, l, pi, li); });
    });
    foot(d);
    if (!pages.some(ls => ls.length)) d.append(el('p', 'dempty', 'Nothing to show yet'));
    return;
  }
  // slides
  if (st.titleBlock) {
    const d = sheet(); d.classList.add('tp-title'); d.style.padding = '0 8%';
    d.append(el('h1', null, title || 'Notes')); if (st.author) d.append(el('p', null, st.author)); d.append(el('p', null, today()));
    d.querySelector('h1').style.cssText = 'font-size:1.6em;font-weight:500;margin:0 0 .5em';
  }
  pages.forEach((lines, pi) => {
    const ready = lines.filter(l => l.kind === 'wait' || (l.value || '').trim());
    if (!ready.length) return;
    const d = sheet(); let head = `Page ${pi + 1}`, startIdx = 0;
    const first = lines.findIndex(l => l.kind === 'wait' || (l.value || '').trim());
    if (lines[first] && lines[first].kind === 'text' && lines[first].value.length <= 60) { head = lines[first].value; startIdx = first + 1; }
    const fh = el('div', 'fh', head); d.append(fh);
    if (startIdx && onLine) { fh.style.cursor = 'pointer'; fh.onclick = () => onLine(pi, first); }
    const fb = el('div', 'fb'); d.append(fb);
    let ul = null;
    lines.forEach((l, li) => {
      if (li < startIdx || !(l.kind === 'wait' || (l.value || '').trim())) return;
      if (l.kind === 'text' && st.bullets) { if (!ul) { ul = el('ul'); fb.append(ul); } const it = el('li'); ul.append(it); line(it, l, pi, li); return; }
      ul = null; line(fb, l, pi, li);
    });
  });
}

export function renderPrint(root, pages, st, title) {
  const slides = st.format === 'slides';
  const mm = slides ? (st.aspect === '169' ? [160, 90] : [128, 96]) : (st.paper === 'letter' ? [215.9, 279.4] : [210, 297]);
  const px = mm[0] / 25.4 * 96;
  renderPreview(root, pages, st, title, { widthPx: px });
  let s = document.getElementById('pageSize');
  if (!s) { s = document.createElement('style'); s.id = 'pageSize'; document.head.append(s); }
  s.textContent = `@media print{@page{size:${mm[0]}mm ${mm[1]}mm;margin:0}}`;
}
