# Third-party notices

Local Workbench's original code is licensed under the MIT license in `LICENSE`.
Third-party dependencies retain their own licenses.

The packaged application includes [`licenses/DEPENDENCY-LICENSES.txt`](licenses/DEPENDENCY-LICENSES.txt)
with available upstream license and NOTICE files from installed production npm
packages and the Windows Rust dependency graph. Regenerate before packaging with
`python scripts/collect-licenses.py`. Native audio capture uses CPAL under its
upstream license; see the dependency inventory for its full notice.

## Markdown rendering

The assistant uses [react-markdown](https://github.com/remarkjs/react-markdown)
and [remark-gfm](https://github.com/remarkjs/remark-gfm), both MIT licensed.
Their dependency license notices remain in the npm packages. Markdown content is
rendered locally; no remote renderer, fonts or CDN is required.

## React Bits — Strands, Lattice Loader, Thought Line, Voice Pill, Line Sidebar and Squish Switch

Copyright © 2026 David Haz.

`src/vendor/strands/`, `src/vendor/lattice-loader/`, `src/vendor/thought-line/`, `src/vendor/voice-pill/`, `src/vendor/line-sidebar/` and `src/vendor/squish-switch/` originate from
[React Bits](https://github.com/DavidHDev/react-bits), used as part of this application.
They are licensed under **MIT + Commons Clause**, rather than this project's MIT
license. The complete license is preserved in
[`licenses/react-bits-LICENSE.md`](licenses/react-bits-LICENSE.md).
The app does not sell or distribute these components as a standalone product.

## Motion Prompt — login showcase and avatar zoom

The title reveal and easing helpers in the optional login showcase adapt
[Motion Prompt #005](https://showheyohtaki.github.io/motion-prompt/#005).
The avatar zoom control adapts the track, thumb, and reset timing from
[Motion Prompt #062](https://showheyohtaki.github.io/motion-prompt/#062) to a single interactive handle.
Copyright © 2026 Shohei Ohtaki, [MIT license](licenses/motion-prompt-LICENSE.txt).
