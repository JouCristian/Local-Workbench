import { createServer } from 'vite';
import { webkit, chromium } from 'playwright';
import assert from 'node:assert/strict';
const server = await createServer({
  server: { host: '127.0.0.1', port: 0 },
  plugins: [
    {
      name: 'sheet',
      configureServer(s) {
        s.middlewares.use('/sheet-check', async (_, res) => {
          res.setHeader('Content-Type', 'text/html');
          res.end(
            await s.transformIndexHtml(
              '/sheet-check',
              `<div id="root" class="app-frame" data-screen="me"></div><script type="module">
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {MobileSheet} from '/src/MobileSheet.tsx'
    import '/src/styles.css'
    import '/src/workbench.css'
    const h=React.createElement
    createRoot(document.querySelector('#root')).render(h(MobileSheet,{kind:'form',sizeKey:'test',title:'Test',onDismiss:()=>{}},h('div',{style:{height:180}},h('input'))))
    </script>`,
            ),
          );
        });
      },
    },
  ],
});
try {
  await server.listen();
  for (const engine of [chromium, webkit]) {
    const b = await engine.launch(engine === chromium ? { channel: 'msedge' } : {});
    try {
      const page = await b.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(server.resolvedUrls.local[0] + 'sheet-check');
      await page.locator('input').focus();
      await page.waitForTimeout(600);
      const result = await page.evaluate(async () => {
        const panel = document.querySelector('.workbench-sheet-panel');
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        let count = 0;
        const observer = new ResizeObserver(() => count++);
        observer.observe(panel, { box: 'border-box' });
        await pause(60);
        count = 0;
        const top = () => panel.getBoundingClientRect().top;
        const move = (h) => {
          Object.defineProperty(visualViewport, 'height', { configurable: true, value: h });
          visualViewport.dispatchEvent(new Event('resize'));
        };
        const start = top();
        move(524);
        await pause(145);
        const mid = top();
        await pause(350);
        const end = top();
        move(844);
        await pause(145);
        const closing = top();
        await pause(350);
        const rest = top();
        observer.disconnect();
        const retarget = async (height) => {
          let before;
          requestAnimationFrame(() => {
            before = top();
          });
          move(height);
          await new Promise(requestAnimationFrame);
          return Math.abs(top() - before);
        };
        move(524);
        await pause(100);
        const correction = await retarget(500);
        await pause(80);
        const reverse = await retarget(844);
        await pause(450);
        return { count, start, mid, end, closing, rest, correction, reverse, final: top() };
      });
      console.log(engine.name(), result);
      const { start, mid, end, closing, rest } = result;
      assert(
        result.correction < 2 && result.reverse < 2 && Math.abs(result.final - start) < 1,
        'interruptions preserve the current frame',
      );
      assert(result.count <= 3, 'keyboard travel should not resize the sheet on each frame');
      assert(
        start > mid &&
          mid > end &&
          end < closing &&
          closing < rest &&
          Math.abs(rest - start) < 1 &&
          Math.abs(start - end - 320) < 1,
      );
    } finally {
      await b.close();
    }
  }
} finally {
  await server.close();
}
