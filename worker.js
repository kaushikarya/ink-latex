// Recognisers, run off the main thread.
//  - Maths: Texo (alephpi/FormulaNet), handwriting/printed formula -> LaTeX
//  - Text:  TrOCR small handwritten (Xenova/trocr-small-handwritten), handwriting line -> text
// The engine comes from jsDelivr and the models from Hugging Face on first use, then stay cached on the device.
const TRANSFORMERS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.5/dist/transformers.min.js';
const MATH_MODEL = 'alephpi/FormulaNet';
const TEXT_MODEL = 'Xenova/trocr-small-handwritten';
let T, math, tok, textPipe, textLoading;

const progress = which => d => self.postMessage({ type: 'progress', model: which, data: { status: d.status, file: d.file, loaded: d.loaded, total: d.total } });

async function lib() {
  if (T) return T;
  T = await import(TRANSFORMERS);
  T.env.allowLocalModels = false; T.env.allowRemoteModels = true; T.env.useBrowserCache = typeof caches !== 'undefined';
  T.env.backends.onnx.wasm.proxy = false;
  return T;
}
async function initMath() {
  await lib();
  math = await T.VisionEncoderDecoderModel.from_pretrained(MATH_MODEL, { dtype: 'fp32', device: 'wasm', progress_callback: progress('math') });
  tok = await T.PreTrainedTokenizer.from_pretrained(MATH_MODEL);
  self.postMessage({ type: 'ready', model: 'math' });
}
function initText() {
  return textLoading ||= (async () => {
    await lib();
    textPipe = await T.pipeline('image-to-text', TEXT_MODEL, { dtype: 'q8', device: 'wasm', progress_callback: progress('text') });
    self.postMessage({ type: 'ready', model: 'text' });
  })();
}

async function readMath(pixels) {
  const t = new T.Tensor('float32', pixels, [1, 1, 384, 384]);
  const out = await math.generate({ inputs: T.cat([t, t, t], 1), max_new_tokens: 512 });
  return tok.batch_decode(out, { skip_special_tokens: true })[0];
}
async function readText(rgba, w, h) {
  const img = new T.RawImage(rgba, w, h, 4).rgb();
  const out = await textPipe(img, { max_new_tokens: 96 });
  return (out[0] && out[0].generated_text || '').trim();
}

const mathReady = initMath().catch(e => { self.postMessage({ type: 'error', model: 'math', message: String(e && e.message || e) }); throw e; });

self.onmessage = async ({ data }) => {
  const { type, id } = data;
  try {
    if (type === 'math') { await mathReady; self.postMessage({ type: 'result', id, text: await readMath(data.pixels) }); }
    else if (type === 'text') { await initText(); self.postMessage({ type: 'result', id, text: await readText(data.rgba, data.w, data.h) }); }
  } catch (e) {
    self.postMessage({ type: 'error', id, model: type, message: String(e && e.message || e) });
  }
};
