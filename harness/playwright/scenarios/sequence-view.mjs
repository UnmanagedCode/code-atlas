// Sequence views on the `sequences` project at 1920×1080, 2560×1440 and 3440×1440. On `checkout-calls` (33 messages over 9
// participants of every kind):
// - labels, notes, message numbers, fragment kinds, header kinds and badges stay at 10px or more on screen; a number fits its
//   circle and a fragment kind its box; a picture that overflows the stage by at most SPLIT_MAX overflows both sides alike, a wider
//   one starts at the left with participant 1 whole;
// - labels are whole, apart and inside their columns, and each fragment box encloses exactly its messages;
// - at 1920×1080 the fit stops at the floor, the view is cropped and the crop chip names the messages in view, and after a pan down
//   the participants' names are pinned at the top, and every message the chip names clears the pinned strip, its number circle and
//   its label both (again after a nudge that leaves a row's label under the strip);
// - links go to the caller's code (a message) or the type's code (a type header);
// - statuses: the dropped call reads differs, the deleted caller missing, the Kotlin calls unsupported with ≈;
// - the type header reads its kind from the class view and "Show in" opens the class view at that type.
// On `wide-calls` (14 participants) the chip names the participants in view. In transition mode (`sequence-change`) the added,
// edited and removed messages are marked, the added call reads planned, and the Build badge is the bar's to-build plus diverged.
// Prints a `metrics` line per step.
import { effectivePx, flowMetrics, fragmentMetrics } from '../measure.mjs';
import { SEQUENCE_CLASSES, SEQUENCE_TRANSITION, SEQUENCE_VIEW, WIDE_VIEW } from '../fixtures/sequences.mjs';

const SIZES = [[1920, 1080], [2560, 1440], [3440, 1440]];
const Q = `?project=sequences&view=${SEQUENCE_VIEW}`;
const MESSAGES = 33;
const FRAGMENTS = 3;
const metric = (step, m) => console.log(`  metrics ${step} ${JSON.stringify(m)}`);
const SMALL_TEXT = ['.atlas-flow-num', '.atlas-flow-fragment-kind', '.atlas-seq-head-kind', '.atlas-seq-stage .atlas-badge'];

/** The pinned strip's rect and each message row's number circle and label tops (frame px), in message order. */
const pinnedRows = (frame) => frame.locator('[data-atlas-pinned-headers]').evaluate((strip) => {
  const s = strip.getBoundingClientRect();
  const labels = [...document.querySelectorAll('.atlas-flow-label[data-step]')];
  const rows = [...document.querySelectorAll('g.atlas-flow-arrow')].map((g, i) => ({ circleTop: g.querySelector('circle').getBoundingClientRect().top, labelTop: labels[i].getBoundingClientRect().top }));
  return { strip: { top: s.top, bottom: s.bottom }, rows };
});

/** Whether the rows the chip names (`Messages a–b of N`) all clear the strip, and the row before them does not. */
function clearOfStrip(m, chipText) {
  const [, a, b] = /^Messages (\d+)–(\d+)/.exec(chipText) ?? [];
  const named = m.rows.slice(Number(a) - 1, Number(b));
  const under = named.filter((r) => r.circleTop < m.strip.bottom - 0.5 || r.labelTop < m.strip.bottom - 0.5);
  const before = m.rows[Number(a) - 2];
  return { first: Number(a), under: under.length, firstRow: named[0], beforeClears: !!before && Math.min(before.circleTop, before.labelTop) >= m.strip.bottom - 0.5 };
}

export default async function sequenceView(ctx) {
  const { page, check, shot } = ctx;
  const app = () => ctx.app();
  const ready = async () => {
    await app().locator('.atlas-flow-label').first().waitFor();
    await app().locator('[data-atlas-render="ready"]').waitFor();
    // The type headers' kinds come from the class view, loaded in the background.
    await app().getByText('«struct»').first().waitFor();
    await page.waitForTimeout(300);
  };
  const stage = () => app().locator('[role="region"][aria-label$=": sequence"]');
  const msg = (i) => app().locator(`[data-message="${i}"] [data-atlas-status]`);

  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });
    await ctx.open(Q);
    await ready();
    const labelPx = await effectivePx(app(), '.atlas-flow-label [data-message]');
    const notePx = await effectivePx(app(), '.atlas-flow-note');
    const flow = await flowMetrics(app());
    const frags = await fragmentMetrics(app());
    const cropped = await stage().getAttribute('data-atlas-cropped');
    const chip = app().locator('[data-atlas-crop-cue]');
    metric(`${tag} text`, { labelPx, notePx, zoom: await stage().getAttribute('data-atlas-zoom'), cropped, chip: await chip.count() ? await chip.innerText() : null });
    metric(`${tag} layout`, { ...flow, texts: undefined, ...frags });
    const small = {};
    for (const sel of SMALL_TEXT) small[sel] = await effectivePx(app(), sel);
    const fit = await app().locator('.atlas-stage').first().evaluate((st) => {
      const s = st.getBoundingClientRect();
      const l = st.firstElementChild.getBoundingClientRect();
      const nums = [...st.querySelectorAll('g.atlas-flow-arrow')].map((g) => g.querySelector('text').getBBox().width - 2 * Number(g.querySelector('circle').getAttribute('r')));
      const kinds = [...st.querySelectorAll('.atlas-flow-fragment-kind')].map((k) => k.scrollWidth - k.clientWidth);
      return { left: s.left - l.left, right: l.right - s.right, numOver: Math.max(...nums), kindOver: Math.max(...kinds) };
    });
    metric(`${tag} small text`, { ...small, ...fit });
    check(Object.values(small).every((px) => px !== null && px >= 9.95), `${tag}: numbers, fragment kinds, header kinds and badges are at least 10px on screen (${Object.values(small).map((px) => px?.toFixed(2)).join(' / ')})`);
    check(fit.numOver <= 0 && fit.kindOver <= 0, `${tag}: each message number fits its circle and each fragment kind its box (${fit.numOver.toFixed(1)} / ${fit.kindOver})`);
    if (fit.left > 0.5 || fit.right > 0.5) check(Math.abs(fit.left - fit.right) < 1, `${tag}: a picture just wider than the stage overflows both sides alike (${fit.left.toFixed(1)} / ${fit.right.toFixed(1)})`);
    check(flow.labels === MESSAGES, `${tag}: ${MESSAGES} message labels (${flow.labels})`);
    check(labelPx >= 9.95 && notePx >= 9.95, `${tag}: labels and notes are at least 10px on screen (${labelPx?.toFixed(1)} / ${notePx?.toFixed(1)})`);
    check(flow.clipped.length === 0 && flow.overlaps === 0 && flow.overArrows === 0 && flow.pastLifeline === 0, `${tag}: labels whole, apart and inside their columns`);
    check(frags.fragments === FRAGMENTS && frags.stepsOutside === 0 && frags.foreignInside === 0 && frags.labelOverlaps === 0 && frags.notNested === 0, `${tag}: ${FRAGMENTS} fragment boxes, each enclosing exactly its messages, the loop inside the alt`);
    if (cropped !== null) check(/^Messages 1–\d+ of 33$/.test(await chip.innerText()), `${tag}: the cropped view's chip names the messages in view (${await chip.innerText()})`);
    else check(await chip.count() === 0, `${tag}: a view that fits shows no chip`);
    await shot(`fit-${tag}`);

    if (w === 1920) {
      check(cropped !== null, `${tag}: the fit stops at the floor and the view is marked cropped`);
      check(await app().locator('[data-atlas-pinned-headers]').count() === 0, `${tag}: no pinned names while the headers are in view`);
      const box = await stage().boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height - 60);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height - 360, { steps: 8 });
      await page.mouse.move(box.x + box.width / 2, box.y + 60, { steps: 8 });
      await page.mouse.up();
      await app().locator('[data-atlas-pinned-headers]').waitFor();
      const pinned = await app().locator('[data-atlas-pinned-headers] span').allInnerTexts();
      const after = await chip.innerText();
      check(pinned.includes('CheckoutService') && pinned.includes('Storefront') && pinned.includes('Shopper'), `${tag}: after a pan down the participants' names are pinned at the top (${pinned.join(', ')})`);
      check(/^Messages ([2-9]|\d\d+)–\d+ of 33$/.test(after), `${tag}: the chip follows the pan (${after})`);
      const m1 = await pinnedRows(app());
      const c1 = clearOfStrip(m1, after);
      metric(`${tag} pinned`, { strip: m1.strip, chip: after, firstRow: c1.firstRow, under: c1.under });
      check(c1.under === 0, `${tag}: every message the chip names clears the pinned strip (${c1.under} under it; strip ${m1.strip.top.toFixed(1)}–${m1.strip.bottom.toFixed(1)}, row ${c1.first} circle ${c1.firstRow?.circleTop.toFixed(1)} label ${c1.firstRow?.labelTop.toFixed(1)})`);
      check(!c1.beforeClears, `${tag}: the chip's first message is the first one clear of the strip`);
      await shot(`pinned-${tag}`);
      // Nudge the first named row's label 8px under the strip: that row leaves the chip, and the rows it names still clear the strip.
      const dy = m1.strip.bottom - 8 - c1.firstRow.labelTop;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + dy, { steps: 6 });
      await page.mouse.up();
      await page.waitForTimeout(100);
      const nudged = await chip.innerText();
      const m2 = await pinnedRows(app());
      const c2 = clearOfStrip(m2, nudged);
      const straddler = m2.rows[c1.first - 1];
      metric(`${tag} pinned nudged`, { strip: m2.strip, chip: nudged, straddler, firstRow: c2.firstRow, under: c2.under });
      check(straddler.labelTop < m2.strip.bottom && straddler.circleTop >= m2.strip.bottom, `${tag}: the nudge leaves row ${c1.first}'s label under the strip, its circle below it`);
      check(c2.first === c1.first + 1 && c2.under === 0 && !c2.beforeClears, `${tag}: the chip drops that row and names only rows clear of the strip (${nudged})`);
      await shot(`pinned-nudged-${tag}`);
    }
  }

  // Links and statuses, at 2560×1440.
  await page.setViewportSize({ width: 2560, height: 1440 });
  await ctx.open(Q);
  await ready();
  check((await msg(6).getAttribute('href') ?? '').includes('src%2Fcheckout.ts') || (await msg(6).getAttribute('href') ?? '').includes('src/checkout.ts'), 'a message label links to its caller\'s code');
  check(await msg(6).getAttribute('data-atlas-status') === 'differs', 'the dropped call reads differs');
  check(/does not call validate/.test(await msg(6).getAttribute('title') ?? ''), 'and says which call the caller no longer makes');
  check(await msg(20).getAttribute('data-atlas-status') === 'missing' && await msg(22).getAttribute('data-atlas-status') === 'missing', 'the messages of the deleted caller read missing');
  check(await msg(15).getAttribute('data-atlas-status') === 'unsupported' && await app().locator('[data-message="15"] ~ .atlas-approximate, [data-message="15"] .atlas-approximate').count() === 1, 'the Kotlin call reads unsupported with ≈');
  check(await msg(3).getAttribute('data-atlas-status') === 'ok', 'a call the caller makes reads ok');
  check(await app().locator('[data-message="0"] a').count() === 0, 'a message with no anchor links nowhere');
  // The headers repeat below the lifelines: the top row is the first of each.
  const gateway = app().locator('[data-participant="gateway"]').first();
  check((await gateway.innerText()).includes('«struct»') && (await gateway.innerText()).includes('Gateway'), 'a type header reads its kind and name from the class view');
  check(((await gateway.getByRole('link', { name: 'Gateway' }).getAttribute('href')) ?? '').includes('gateway.go'), 'a type header links to its type\'s code');
  check(await app().locator('[data-participant="shopper"] a').count() === 0, 'an actor header links nowhere');
  check(await app().locator('[data-participant="mailer"]').first().locator('.atlas-approximate').count() === 1, 'the Kotlin type header carries ≈');
  const opened = (await ctx.opened()).length;
  await msg(6).click();
  check((await ctx.opened()).length === opened + 1, 'a click on a message label opens its caller');
  await app().locator('[data-participant="api"] .atlas-node').first().click();
  await page.waitForTimeout(300);
  check((await ctx.search()).includes('el=api'), 'a click on an element header selects it');
  await shot('statuses');
  await app().getByRole('button', { name: 'Close inspector' }).click().catch(() => {});
  await gateway.getByRole('button', { name: /^Show in / }).click();
  await app().locator('.atlas-type[data-atlas-type="gateway"]').waitFor();
  const search = await ctx.search();
  check(search.includes(`view=${SEQUENCE_CLASSES}`) && search.includes('el=gateway'), `"Show in" opens the class view at the type (${search})`);

  // Wide: the chip names the participants in view.
  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });
    await ctx.open(`?project=sequences&view=${WIDE_VIEW}`);
    await app().locator('.atlas-flow-label').first().waitFor();
    await page.waitForTimeout(300);
    const chip = app().locator('[data-atlas-crop-cue]');
    const text = await chip.count() ? await chip.innerText() : null;
    const labelPx = await effectivePx(app(), '.atlas-flow-label [data-message]');
    metric(`${tag} wide`, { text, labelPx, zoom: await stage().getAttribute('data-atlas-zoom') });
    check(labelPx >= 9.95, `${tag} wide: labels at least 10px (${labelPx?.toFixed(1)})`);
    if (w < 3440) check(/participants 1–\d+ of 14$/.test(text ?? ''), `${tag} wide: the chip names the participants in view (${text})`);
    else check(text === null || /participants \d+–\d+ of 14$/.test(text), `${tag} wide: any chip names the participants in view (${text})`);
    await shot(`wide-${tag}`);
  }

  // Transition: the diff of the after side.
  for (const [w, h] of SIZES) {
    const tag = `${w}x${h}`;
    await page.setViewportSize({ width: w, height: h });
    await ctx.open(`${Q}&transition=${SEQUENCE_TRANSITION.id}`);
    await ready();
    const changed = (c) => app().locator(`.atlas-flow-label[data-change="${c}"]`);
    check(await changed('added').count() === 1 && await changed('changed').count() === 1 && await changed('removed').count() === 1, `${tag}: one added, one edited and one removed message`);
    check((await changed('added').innerText()).includes('audit the order') && (await changed('removed').innerText()).includes('UPDATE status'), `${tag}: the marks are on the right messages`);
    check(await changed('added').locator('[data-atlas-status="planned"]').count() === 1, `${tag}: the added call reads planned`);
    const tagPx = await effectivePx(app(), '.atlas-seq-stage .atlas-change-tag');
    check(tagPx !== null && tagPx >= 9.95, `${tag}: change tags are at least 10px on screen (${tagPx?.toFixed(2)})`);
    check(await app().locator('[data-message] [data-atlas-status="differs"]').count() === 1, `${tag}: the dropped call still reads differs, on its own message`);
    const flow = await flowMetrics(app());
    const frags = await fragmentMetrics(app());
    check(flow.clipped.length === 0 && flow.overlaps === 0 && flow.overArrows === 0, `${tag}: labels whole and apart with the ghost drawn`);
    check(frags.fragments === FRAGMENTS && frags.stepsOutside === 0 && frags.foreignInside === 0 && frags.notNested === 0, `${tag}: fragments still enclose exactly their messages`);
    const chips = await page.evaluate(() => { const n = (s) => document.querySelector(s)?.textContent ?? ''; return { built: n('[data-verdict="resolved"]'), pending: n('[data-verdict="pending"]'), diverged: n('.atlas-verdict-chip[data-verdict="diverged"]') }; });
    const badge = Number((await app().getByRole('tab', { name: /Build/ }).innerText()).replace(/\D+/g, ''));
    const num = (t) => Number(/\d+/.exec(t)?.[0] ?? 0);
    check(badge === num(chips.pending) + num(chips.diverged), `${tag}: the Build badge (${badge}) is the bar's to-build plus diverged (${chips.pending} / ${chips.diverged})`);
    await shot(`transition-${tag}`);
  }
}
