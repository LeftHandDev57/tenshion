// Drives the elastic cord and stretchy wordmark in a real browser: landing page and a test-page band.
import { loadPlaywright, fileUrl, outDir } from './_env.mjs';
import path from 'path';

let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
const browser = await loadPlaywright().chromium.launch();
const wd = (el) => el.evaluate((n) => parseFloat(/"wdth" ([\d.]+)/.exec(n.style.fontVariationSettings || '')[1]));

async function run(label, url, sel) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }), pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', (e) => errs.push(String(e)));
  await pg.goto(url);
  if (sel.pre) await sel.pre(pg);
  await pg.waitForSelector(sel.mark + ' .tl');
  await pg.waitForTimeout(sel.settle ?? 2800);                                    // initial taut-to-relaxed settle
  const ls = pg.locator(sel.mark + ' .tl'), n = await ls.count();
  ok(n >= 8, `${label}: wordmark split into ${n} letters`);
  ok(Math.abs((await wd(ls.first())) - 100) < 0.6 && Math.abs((await wd(ls.last())) - 100) < 0.6, `${label}: letters rest at width 100 after the intro`);
  const d0 = await pg.locator(sel.path).getAttribute('d');

  // pull the middle of the cord far to the right and down
  const grab = async (page) => { if (sel.svg) { const r = await page.locator(sel.svg).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height * 0.70 }; } const hb = await page.locator(sel.hit).boundingBox(); return { x: hb.x + hb.width / 2, y: hb.y + hb.height * 0.5 }; };
  const g0 = await grab(pg), sx = g0.x, sy = g0.y;
  await pg.mouse.move(sx, sy); await pg.mouse.down();
  await pg.mouse.move(sx + 160, sy + 30, { steps: 6 }); await pg.mouse.move(sx + 380, sy + 60, { steps: 8 });
  const right = await wd(ls.last()), left = await wd(ls.first());
  ok(right > left + 8, `${label}: pulled right, right-hand letters stretch (${right.toFixed(0)}) and left bunch (${left.toFixed(0)})`);
  ok((await pg.locator(sel.path).getAttribute('d')) !== d0, `${label}: cord curve follows the pointer`);
  ok(await pg.evaluate(() => document.documentElement.classList.contains('pulling')), `${label}: grabbing state while held`);
  await pg.screenshot({ path: path.join(outDir, `tension-${label}-pulled.png`) });
  await pg.mouse.up();

  // swing back past rest then settle
  await pg.waitForTimeout(260);
  const swing = await wd(ls.last());
  await pg.waitForTimeout(2600);
  ok(Math.abs((await wd(ls.last())) - 100) < 0.6 && Math.abs((await wd(ls.first())) - 100) < 0.6, `${label}: letters settle back to 100 (mid-swing was ${swing.toFixed(0)})`);
  ok((await pg.locator(sel.path).getAttribute('d')) === d0, `${label}: cord returns exactly to rest`);

  // grab the wordmark itself and drag left: left letters stretch
  const mb = await pg.locator(sel.mark).boundingBox();
  await pg.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2); await pg.mouse.down();
  await pg.mouse.move(mb.x + mb.width / 2 - 120, mb.y + mb.height / 2 + 20, { steps: 8 });
  const l2 = await wd(ls.first()), r2 = await wd(ls.last());
  ok(l2 > r2 + 5, `${label}: dragging the wordmark left stretches the left letters (${l2.toFixed(0)} vs ${r2.toFixed(0)})`);
  await pg.mouse.up(); await pg.waitForTimeout(2600);
  ok(errs.length === 0, `${label}: no page errors ${errs.join('|')}`);

  if (sel.key) {                                                         // keyboard: arrow key kicks the cord
    await pg.focus(sel.key); await pg.keyboard.press('ArrowRight'); await pg.waitForTimeout(120);
    ok((await pg.locator(sel.path).getAttribute('d')) !== d0, `${label}: arrow key moves the cord`);
    await pg.waitForTimeout(2600);
  }
  // reduced motion: drag works, no wobble, no intro
  const rctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' }), rp = await rctx.newPage();
  await rp.goto(url); if (sel.pre) await sel.pre(rp); await rp.waitForSelector(sel.mark + ' .tl');
  ok((await rp.locator(sel.path).getAttribute('d')) === d0, `${label}: reduced motion starts at rest with no intro`);
  const rg = await grab(rp);
  await rp.mouse.move(rg.x, rg.y); await rp.mouse.down(); await rp.mouse.move(rg.x + 200, rg.y + 40, { steps: 5 });
  ok((await rp.locator(sel.path).getAttribute('d')) !== d0, `${label}: reduced motion still lets you drag`);
  await rp.mouse.up(); await rp.waitForTimeout(80);
  ok((await rp.locator(sel.path).getAttribute('d')) === d0, `${label}: reduced motion snaps back with no swing`);
  await ctx.close(); await rctx.close();
}

await run('landing', fileUrl('dist/site/index.html'), { mark: '.mark', path: '#cord', hit: '#cordhit', key: '#grip', svg: '#cordsvg', settle: 5200 });
await run('band', fileUrl('dist/site/test.html'), { mark: '.band .bmark', path: '.band .bcord path:not(.hit)', hit: '.band .bcord path.hit' });
await browser.close();
console.log(fails ? `${fails} FAILED` : 'Tension tests passed'); process.exit(fails ? 1 : 0);
