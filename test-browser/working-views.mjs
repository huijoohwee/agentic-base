// Edit, save views and undo in the running local demo.
// Start `npm run dev`, then: node test-browser/working-views.mjs [url]. CHROME_PATH selects another Chromium.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const url = process.argv[2] ?? 'http://127.0.0.1:4174/';
const executablePath = process.env.CHROME_PATH;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const errors = [];
const passed = [];
const step = async (name, run) => { await run(); passed.push(name); };

async function open(context) {
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  return page;
}
const month = new Date().toISOString().slice(0, 7);
const day = number => `${month}-${String(number).padStart(2, '0')}`;

try {
  // Each context has its own storage, so the reader's own sample is never touched.
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, timezoneId: 'UTC' });
  context.setDefaultTimeout(5000);
  const page = await open(context);
  const layout = value => page.getByLabel('View layout').selectOption(value);
  const action = name => page.locator('#view-toolbar').getByRole('button', { name });
  const lane = name => page.locator(`[data-base-group][aria-label="Group: ${name}"]`);
  const card = (name, title) => lane(name).locator('[data-base-card]', { hasText: title });
  const onDay = (date, title) => page.getByRole('list', { name: `Day preview ${date}` }).getByRole('button', { name: `Open record: ${title}` });
  const cell = (row, column) => page.locator('#table-host tbody tr', { hasText: row }).locator('td[tabindex]').nth(column);
  // Start the drag, then scroll to the target with the button held down, as a reader does.
  async function dragWhileScrolling(source, target) {
    await source.scrollIntoViewIfNeeded();
    const from = await source.boundingBox();
    await page.mouse.move(from.x + 10, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(from.x + 30, from.y + 5, { steps: 4 });
    await target.evaluate(element => element.scrollIntoView({ block: 'center' }));
    const to = await target.boundingBox();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 4 });
    await page.mouse.up();
  }
  await page.getByRole('button', { name: 'Create local sample' }).click();
  await cell('Plan the first', 0).waitFor();

  await step('table cells are edited from the keyboard with one editor', async () => {
    await cell('Plan the first', 0).focus();
    for (let index = 0; index < 4; index += 1) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#table-host input[aria-label="Edit Points"]').count(), 1);
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('8');
    await page.keyboard.press('Enter');
    await page.locator('#table-host td[tabindex]', { hasText: /^8$/ }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '8');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    assert.equal(await cell('Plan the first', 4).textContent(), '8');
  });

  await step('a status is chosen from the keyboard', async () => {
    const status = cell('Plan the first', 1);
    await status.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Choose Status' }).waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    assert.equal(await status.textContent(), 'Todo');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Todo');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.tagName === 'TD' && document.activeElement.textContent === 'Doing');
    await page.locator('#view-toolbar').getByRole('button', { name: 'Undo' }).click();
    await page.waitForFunction(() => document.querySelector('#table-host').textContent.includes('Todo'));
  });

  await step('group headings stay read-only', async () => {
    assert.equal(await page.locator('#table-host tbody tr', { hasText: 'Region: APAC' }).locator('td[tabindex]').count(), 0);
  });

  await step('a card moves by drag, by menu and by keyboard', async () => {
    await layout('kanban');
    await card('Todo', 'Plan the first').locator('header').dragTo(lane('Doing'));
    await card('Doing', 'Plan the first').waitFor();
    await card('Doing', 'Plan the first').getByLabel('Card menu').click();
    await page.getByRole('menuitem', { name: 'Move to' }).click();
    await page.getByRole('menuitem', { name: 'Done' }).click();
    await card('Done', 'Plan the first').waitFor();
    await card('Done', 'Plan the first').press('Alt+ArrowLeft');
    await card('Doing', 'Plan the first').waitFor();
  });

  await step('a refused move explains itself and changes nothing', async () => {
    await card('Doing', 'Prove offline').locator('header').dragTo(lane('Ungrouped'));
    await page.locator('#message.error', { hasText: 'status is required' }).waitFor();
    await card('Doing', 'Prove offline').waitFor();
  });

  await step('a record moves between days and keeps focus', async () => {
    await layout('calendar');
    await onDay(day(8), 'Plan the first').press('Alt+ArrowDown');
    await onDay(day(15), 'Plan the first').waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Open record: Plan the first integration');
    await dragWhileScrolling(onDay(day(15), 'Plan the first'), page.locator('td.base-calendar-day').filter({ has: page.locator(`[data-calendar-date="${day(10)}"]`) }));
    await onDay(day(10), 'Plan the first').waitFor();
    await page.getByText('Unscheduled (1)').click();
    const waiting = page.getByRole('list', { name: 'Records for Unscheduled' }).getByRole('button');
    await dragWhileScrolling(waiting, page.locator('td.base-calendar-day').filter({ has: page.locator(`[data-calendar-date="${day(3)}"]`) }));
    await onDay(day(3), 'Review the shared').waitFor();
  });

  await step('a timeline bar moves and resizes by pointer and keyboard, and undo puts it back', async () => {
    await layout('timeline');
    const bar = page.locator('[data-timeline-record="demo_record_two"]');
    const dates = (start, end) => page.waitForFunction(([from, to]) => {
      const label = document.querySelector('[data-timeline-record="demo_record_two"]')?.getAttribute('aria-label') ?? '';
      const long = value => new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
      return label.endsWith(`${long(from)} to ${long(to)}`);
    }, [start, end]);
    await dates(day(9), day(16));
    const track = await bar.locator('..').boundingBox(), step = track.width / 42;
    async function drag(grip, days) {
      const box = await bar.boundingBox(), x = grip === 'end' ? box.x + box.width - 3 : box.x + box.width / 3, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + days * step, y, { steps: 4 });
      await page.mouse.up();
    }
    await drag('move', 2);
    await dates(day(11), day(18));
    await drag('end', 3);
    await dates(day(11), day(21));
    assert.equal(await page.locator('#linked-workspace').isHidden(), true);
    await bar.press('Alt+ArrowLeft');
    await dates(day(10), day(20));
    await page.waitForFunction(() => document.activeElement?.dataset.timelineRecord === 'demo_record_two');
    for (let turn = 0; turn < 3; turn += 1) { await action('Undo').click(); await page.waitForTimeout(100); }
    await dates(day(9), day(16));
    await layout('calendar');
  });

  await step('a new record starts on the chosen day', async () => {
    await page.locator(`button[aria-label="New record on ${day(20)}"]`).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Book the venue');
    await page.keyboard.press('Enter');
    await onDay(day(20), 'Book the venue').waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 0);
  });

  await step('a saved view survives a reload', async () => {
    await layout('kanban');
    await action('Show open tasks only').click();
    await action(/Sorted by title/).click();
    await action('Save this view').click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Saved view"]')?.selectedOptions[0]?.label === 'Kanban, open tasks, by due date');
    await page.reload();
    await cell('Plan the first', 0).waitFor();
    await page.getByLabel('Saved view', { exact: true }).selectOption({ label: 'Kanban, open tasks, by due date' });
    await card('Doing', 'Plan the first').waitFor();
    assert.equal(await card('Done', 'Review the shared').count(), 0);
    await action('Delete saved view').click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Saved view"]')?.options.length === 1);
  });

  await step('undo and redo step through several changes', async () => {
    await action('Show open tasks only').click();
    await layout('table');
    const read = () => page.locator('#table-host tbody').innerText();
    await cell('Review the shared', 0).waitFor();
    const seen = [await read()];
    for (const points of ['11', '12', '13']) {
      await cell('Plan the first', 4).click();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.type(points);
      await page.keyboard.press('Enter');
      await page.locator('#table-host td[tabindex]', { hasText: new RegExp(`^${points}$`, 'u') }).waitFor();
      seen.push(await read());
    }
    const shows = async text => { for (let turn = 0; turn < 100 && await read() !== text; turn += 1) await page.waitForTimeout(20); assert.equal(await read(), text); };
    for (const text of seen.slice(0, -1).reverse()) { await action('Undo').click(); await shows(text); }
    assert.equal(await action('Undo').isDisabled(), true);
    for (const text of seen.slice(1)) { await action('Redo').click(); await shows(text); }
  });

  await step('a second tab cannot be overwritten', async () => {
    const other = await open(context);
    await other.locator('#table-host tbody tr').first().waitFor();
    await other.locator('#task-form [name="title"]').fill('Added elsewhere');
    await other.getByRole('button', { name: 'Save task' }).click();
    await other.locator('#table-host', { hasText: 'Added elsewhere' }).waitFor();
    await cell('Plan the first', 4).click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('99');
    await page.keyboard.press('Enter');
    await page.locator('#message.error', { hasText: 'CONFLICT' }).waitFor();
    await page.locator('#table-host', { hasText: 'Added elsewhere' }).waitFor();
    assert.equal(await page.locator('#table-host td[tabindex]', { hasText: /^99$/ }).count(), 0);
    await other.close();
  });

  await step('the board menu works inside a shadow root', async () => {
    await page.evaluate(async () => {
      const { mountDataView } = await import('/demo/browser-data-view.js?v=36');
      const host = document.createElement('div');
      host.id = 'shadow-board';
      document.body.prepend(host);
      const target = document.createElement('div');
      host.attachShadow({ mode: 'open' }).append(target);
      const state = { layout: 'kanban', groupByColumnId: 'status', rows: [{ id: 'one', cells: ['One', 'Todo'] }],
        columns: [{ id: 'title', name: 'Title' }, { id: 'status', name: 'Status', kind: 'select', options: ['Todo', 'Done'] }],
        onEditCells: edit => { globalThis.lastShadowEdit = edit; } };
      mountDataView(target, state);
    });
    await page.locator('#shadow-board').getByLabel('Card menu').click();
    await page.locator('#shadow-board').getByRole('menuitem', { name: 'Move to' }).click();
    await page.locator('#shadow-board').getByRole('menuitem', { name: 'Done' }).click();
    assert.deepEqual(await page.evaluate(() => globalThis.lastShadowEdit), { rowId: 'one', values: { status: 'Done' } });
  });
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, passed }));
} finally {
  await browser.close();
}
