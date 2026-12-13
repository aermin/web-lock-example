import { expect, test, type Page } from '@playwright/test';
import { dependencies } from '../package.json';

const engines = {
  polyfill: `Polyfill ${dependencies['navigator.locks']}`,
  native: 'Native Web Locks',
} as const;

type Engine = keyof typeof engines;
type Mode = 'shared' | 'exclusive';

// Check both the engine badge and Chromium's installed request method before driving the UI.
// 操作页面前，核对引擎标识和 Chromium 实际安装的 request 方法。
async function openEngine(page: Page, engine: Engine) {
  await page.goto(`./?engine=${engine}`);
  await expect(page.getByTestId('implementation')).toHaveText(engines[engine]);
  const isNative = await page.evaluate(() =>
    Function.prototype.toString.call(navigator.locks.request).includes('[native code]'),
  );
  expect(isNative).toBe(engine === 'native');
}

// Follow the demo link so peers share the origin and keep the selected engine.
// 通过演示页的链接打开同源标签页，并验证新页保留了所选引擎。
async function openPeer(page: Page) {
  const opened = page.context().waitForEvent('page');
  await page.getByRole('link', { name: 'Open another tab', exact: true }).click();
  const peer = await opened;
  await expect(peer).toHaveURL(page.url());
  await expect(peer.getByTestId('implementation')).toHaveText(
    await page.getByTestId('implementation').innerText(),
  );
  return peer;
}

const clickAction = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true }).click();

const status = (page: Page) => page.getByTestId('tab-status');

// Match each visible count to its rows and lock modes in the same tab's snapshot.
// 从同一标签页核对每组锁的数量、行数和模式。
async function expectSnapshot(page: Page, held: Mode[], pending: Mode[]) {
  for (const [kind, modes] of [['held', held], ['pending', pending]] as const) {
    await expect(page.getByTestId(`${kind}-count`)).toHaveText(String(modes.length));
    const rows = page.getByTestId(`${kind}-list`).getByRole('listitem');
    await expect(rows).toHaveCount(modes.length);
    for (const [index, mode] of modes.entries()) {
      await expect(rows.nth(index)).toContainText(mode);
    }
  }
}

// Start two shared callbacks and confirm their exclusive waiter has entered the queue before releasing either.
// 先让两个标签页持有共享锁，确认独占请求已入队后再开始释放。
async function queueWriterBehindReaders(page: Page) {
  await openEngine(page, 'polyfill');
  const secondReader = await openPeer(page);
  const writer = await openPeer(page);

  await clickAction(page, 'Hold shared');
  await expect(status(page)).toHaveText('Held');
  await clickAction(secondReader, 'Hold shared');
  await expect(status(secondReader)).toHaveText('Held');
  await clickAction(writer, 'Hold exclusive');
  await expect(status(writer)).toHaveText('Pending');
  await expectSnapshot(writer, ['shared', 'shared'], ['exclusive']);
  return { secondReader, writer };
}

test('two shared holders both release before the exclusive waiter is granted', async ({ page }) => {
  const { secondReader, writer } = await queueWriterBehindReaders(page);
  await clickAction(page, 'Release lock');
  await expect(status(page)).toHaveText('Done');
  await expectSnapshot(writer, ['shared'], ['exclusive']);
  await expect(status(secondReader)).toHaveText('Held');
  await expect(status(writer)).toHaveText('Pending');

  await clickAction(secondReader, 'Release lock');
  await expect(status(secondReader)).toHaveText('Done');
  await expect(status(writer)).toHaveText('Held');
  await expectSnapshot(page, ['exclusive'], []);
  await clickAction(writer, 'Release lock');
  await expect(status(writer)).toHaveText('Done');
  await expectSnapshot(page, [], []);
});

test('a queued writer proceeds when two shared holders release concurrently', async ({ page }) => {
  const { secondReader, writer } = await queueWriterBehindReaders(page);
  await Promise.all([
    clickAction(page, 'Release lock'),
    clickAction(secondReader, 'Release lock'),
  ]);
  await expect(status(page)).toHaveText('Done');
  await expect(status(secondReader)).toHaveText('Done');
  await expect(status(writer)).toHaveText('Held');
  await expectSnapshot(writer, ['exclusive'], []);
  await clickAction(writer, 'Release lock');
  await expect(status(writer)).toHaveText('Done');
  await expectSnapshot(writer, [], []);
});

test('ifAvailable returns null while another tab holds the lock', async ({ page }) => {
  await openEngine(page, 'polyfill');
  const contender = await openPeer(page);
  await clickAction(page, 'Hold exclusive');
  await expect(status(page)).toHaveText('Held');

  await clickAction(contender, 'Try if available');
  await expect(contender.getByTestId('event-log')).toContainText('the callback received null');
  await expect(status(contender)).toHaveText('Done');
  await expectSnapshot(contender, ['exclusive'], []);
  await clickAction(page, 'Release lock');
  await expectSnapshot(contender, [], []);
});

test('cancelling a queued request reports AbortError and removes it from the queue', async ({ page }) => {
  await openEngine(page, 'polyfill');
  const waiter = await openPeer(page);
  await clickAction(page, 'Hold exclusive');
  await expect(status(page)).toHaveText('Held');
  await clickAction(waiter, 'Hold exclusive');
  await expect(status(waiter)).toHaveText('Pending');
  await expectSnapshot(page, ['exclusive'], ['exclusive']);

  await clickAction(waiter, 'Cancel request');
  await expect(waiter.getByTestId('event-log')).toContainText('AbortError');
  await expect(status(waiter)).toHaveText('Done');
  await expectSnapshot(page, ['exclusive'], []);
  await clickAction(page, 'Release lock');
  await expectSnapshot(waiter, [], []);
  await expect(status(waiter)).toHaveText('Done');
});

test('stealing a held lock reports AbortError in the former holder', async ({ page }) => {
  await openEngine(page, 'polyfill');
  const nextOwner = await openPeer(page);
  await clickAction(page, 'Hold exclusive');
  await expect(status(page)).toHaveText('Held');
  await clickAction(nextOwner, 'Steal lock');

  await expect(status(nextOwner)).toHaveText('Held');
  await expect(page.getByTestId('event-log')).toContainText('AbortError');
  await expect(status(page)).toHaveText('Done');
  await expectSnapshot(page, ['exclusive'], []);
  await clickAction(nextOwner, 'Release lock');
  await expectSnapshot(page, [], []);
});

test('closing the polyfill holder lets a queued writer acquire the lock', async ({ page }) => {
  await openEngine(page, 'polyfill');
  const waiter = await openPeer(page);
  await clickAction(page, 'Hold exclusive');
  await expect(status(page)).toHaveText('Held');
  await clickAction(waiter, 'Hold exclusive');
  await expect(status(waiter)).toHaveText('Pending');
  await expectSnapshot(waiter, ['exclusive'], ['exclusive']);

  await page.close();
  // The waiting tab may need a heartbeat check to reclaim the departed client's lock.
  // 等待页可能需要通过心跳检查回收已关闭标签页持有的锁。
  await expect(status(waiter)).toHaveText('Held', { timeout: 12_000 });
  await expectSnapshot(waiter, ['exclusive'], []);
  await clickAction(waiter, 'Release lock');
  await expectSnapshot(waiter, [], []);
});

test('the native control queues an exclusive request until the first tab releases', async ({ page }) => {
  await openEngine(page, 'native');
  const nativeWaiter = await openPeer(page);
  await clickAction(page, 'Hold exclusive');
  await expect(status(page)).toHaveText('Held');
  await clickAction(nativeWaiter, 'Hold exclusive');
  await expect(status(nativeWaiter)).toHaveText('Pending');
  await expectSnapshot(page, ['exclusive'], ['exclusive']);

  await clickAction(page, 'Release lock');
  await expect(status(nativeWaiter)).toHaveText('Held');
  await expectSnapshot(page, ['exclusive'], []);
  await clickAction(nativeWaiter, 'Release lock');
  await expectSnapshot(page, [], []);
});
