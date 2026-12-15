import { createServer } from 'vite';
import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, open: false },
  plugins: [
    {
      name: 'feedback-pages',
      configureServer(server) {
        server.middlewares.use('/feedback-check', async (_, res) => {
          res.setHeader('Content-Type', 'text/html');
          res.end(
            await server.transformIndexHtml(
              '/feedback-check',
              `<html><head><meta name="viewport" content="width=device-width"></head><body><div id="root"></div><script type="module">
import React from 'react'
import {createRoot} from 'react-dom/client'
import {Workbench} from '/src/Workbench.tsx'
import {WorkspaceFeedback} from '/src/WorkspaceFeedback.tsx'
import '/src/styles.css'
import '/src/schedule.css'
const h=React.createElement,today='2026-12-15'
function Home(){
const [show,setShow]=React.useState(true)
const [rows,setRows]=React.useState(['10:00','11:05'].map((start_time,i)=>({id:String(i),title:'安排'+i,date:today,period:'exact',start_time,end_time:i?'12:00':'11:00',notes:'',updated_at:'2026-12-15T00:00:00Z'})))
const workspace={phase:'ready',refreshing:true,data:{schedules:rows,projects:[],tasks:[],events:[],stages:[]},commit:async ([{record}])=>setRows(old=>old.map(r=>r.id===record.id?record:r)),undo:show?{revision:1,dismiss:()=>setShow(false)}:undefined}
return h('div',{},h(Workbench,{today,active:true,workspace}),h(WorkspaceFeedback,{view:workspace}))
}
createRoot(document.getElementById('root')).render(h(Home))
</script></body></html>`,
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
    const browser = await engine.launch(engine === chromium ? { channel: 'msedge' } : {});
    try {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        timezoneId: 'Asia/Shanghai',
      });
      page.on('pageerror', (e) => console.error(e.message));
      page.setDefaultTimeout(15000);
      await page.clock.setFixedTime(new Date('2026-12-15T02:30:00Z'));
      await page.goto(server.resolvedUrls.local[0] + 'feedback-check');
      await page.getByText('提前完成').waitFor();
      assert.equal(await page.locator('.wb-refresh').count(), 0);
      assert.equal(await page.locator('.wb-live .wb-meter').getAttribute('aria-valuenow'), '50');
      await page.evaluate(() => {
        window.framesY = [];
        window.exit = false;
        window.heightTween = false;
        function sample() {
          window.framesY.push(
            document.querySelector('#workbench-todos-heading').getBoundingClientRect().top,
          );
          window.heightTween ||= document
            .getAnimations()
            .some((a) => a.effect?.getKeyframes().some((k) => k.height));
          window.exit ||= !!document.querySelector('.wb-flow-out');
          requestAnimationFrame(sample);
        }
        sample();
      });
      await page.getByText('延长 15 分钟').click();
      await page.getByText(/延长后与其他日程冲突/).waitFor();
      await page.waitForTimeout(650);
      assert(await page.evaluate(() => window.heightTween && new Set(window.framesY).size > 3));
      await page.getByText('提前完成').click();
      await page.getByText('安排1', { exact: true }).waitFor();
      assert(await page.evaluate(() => window.exit));
      await page.getByRole('button',{name:'关闭撤销提示'}).click()
      await page.waitForFunction(
        () =>
          !!document
            .querySelector('.wb-toast')
            ?.getAnimations()
            .some((a) => a.effect.getKeyframes().some((k) => k.filter === 'blur(6px)')),
      );
      await page.locator('.wb-toast').waitFor({ state: 'detached' });
      console.log('PASS', engine.name(), 'conflict push, card swap, progress, toast exit');
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
