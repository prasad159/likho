# Notebook

Handwritten notes and PDF markup for iPad and Apple Pencil, as a web app that installs on the Home Screen and works offline.

- Fountain, ball and brush pens, a tilt-shading pencil, highlighter, precise eraser, shapes, tape and laser pointer
- Notebooks, folders, whiteboards, PDF import, photos, typed text
- Audio recording linked to your handwriting
- PDF, picture and `.notebook` export, full backup and restore

Notes are stored only on the device (IndexedDB). Nothing is uploaded.

## Run it

It is plain HTML, CSS and JavaScript with no build step. Serve the folder with any web server, for example `python -m http.server`.
When releasing a change, raise `VERSION` in `sw.js` so installed copies update.

## Libraries

PDF.js (Apache 2.0), pdf-lib, perfect-freehand and fflate (MIT). Their licences are in `vendor/`.
