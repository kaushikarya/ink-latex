# Ink to LaTeX

A GoodNotes-style notebook for iPad. Write on A4 pages with Apple Pencil, then turn the whole notebook into LaTeX: a document or Beamer slides, styled the way you want. It's free, recognition runs on the iPad, and after the first load it works offline.

## Publish on GitHub Pages (free, works from an iPad)
1. Go to github.com and sign in. Tap **+ → New repository**, name it `ink-latex`, choose **Public**, then tap **Create repository**.
2. On the new repository page, tap **uploading an existing file**. Select every file in this folder, including the hidden `.nojekyll` file, then tap **Commit changes**.
3. Open **Settings → Pages**. Under **Build and deployment**, set Source to **Deploy from a branch**, Branch to **main**, and the folder to **/ (root)**, then tap **Save**.
4. Wait about a minute and refresh. GitHub shows your link: `https://YOUR-USERNAME.github.io/ink-latex/`.
5. Open the link in Safari on the iPad and tap **Share → Add to Home Screen**. The app icon appears on your home screen.

To update later, upload the changed files again in the same repository; they replace the old ones. The app picks up the new version the next time it opens online.

## Try it on a computer first (2 minutes)
1. Unzip this folder.
2. Open Terminal in the folder and run `python3 -m http.server 8000`.
3. In Chrome or Safari, open `http://localhost:8000`. You draw with the mouse.

## Writing tips for the best conversion
- Leave a clear gap between lines.
- Put a wide gap between two equations on the same line.
- For a mix of words and maths, put the maths on its own line.
- In the LaTeX screen, tap any line to fix it or switch it between Maths and Text.

## Credits
- Maths recognition: Texo / FormulaNet by Sicheng Mao (AGPL-3.0)
- Handwriting recognition: TrOCR small handwritten (Microsoft), ONNX build by Xenova
- Ink: perfect-freehand by Steve Ruiz (MIT)
- Runs on Transformers.js. Uses KaTeX for display, jsPDF for PDF export and pdf.js to open PDFs.
