// Pausing a recording in the built app: from the app and from the meeting overlay, what ends up in
// the file, the transcript and the notes prompt, and stopping while paused.

import { describe, expect, it } from 'vitest';
import { useMeetMind } from './harness';

const app = useMeetMind({ name: 'pause', config: { meetingDetection: true } });

const timer = () => app.page().getByRole('timer', { name: 'Recording time' }).innerText();

/** Waits until the recording bar shows at least `seconds` recorded. */
const recorded = (seconds: number) => expect.poll(async () => {
  const [m, s] = (await timer()).split(':').map(Number);
  return m * 60 + s;
}, { timeout: 15_000, interval: 100 }).toBeGreaterThanOrEqual(seconds);

const begin = () => app.page().getByRole('banner').getByRole('button', { name: 'Record', exact: true }).click();

describe('pausing a recording', () => {
  let id = '';

  it('stops the clock and the recording until it is resumed', async () => {
    id = await app.recordMeeting(begin, async () => {
      await recorded(2);
      await app.page().waitForTimeout(400);
      await app.button('Pause').click();
      await app.button('Resume').waitFor();
      const shown = await timer();
      await app.shot('paused');

      const overlay = await app.overlay();
      await overlay.getByText('Paused', { exact: false }).waitFor();
      await app.page().waitForTimeout(5000);
      expect(await timer()).toBe(shown);

      await overlay.getByRole('button', { name: 'Resume recording' }).click();
      await app.button('Pause').waitFor();
      await recorded(5);
      await app.button('Stop recording').click();
    });

    const { duration_seconds: duration, pauses } = await app.session(id);
    expect(duration).toBeGreaterThanOrEqual(4);
    expect(duration).toBeLessThanOrEqual(7); // 10 or more if the pause had been recorded
    expect(pauses).toHaveLength(1);
    expect(pauses[0].at).toBeGreaterThan(2);
    expect(pauses[0].at).toBeLessThan(3.2);
    expect(pauses[0].seconds).toBeGreaterThanOrEqual(5);
  });

  it('tells the notes model where the gap is', () => {
    expect(app.lastPrompt()).toMatch(/offers go out on Monday\.\n\[Recording paused for \d+ sec\]\n\[00:02\] Speaker A: Good/);
    expect(app.lastPrompt()).toContain('do not guess it');
  });

  it('marks the pause in the transcript', async () => {
    await app.nav('Meetings');
    await app.page().getByRole('main').getByRole('button', { name: 'Title from the model' }).first().click();
    await app.page().getByRole('tab', { name: 'Transcript' }).click();
    const lines = app.page().getByRole('main').getByRole('listitem');
    await expect.poll(() => lines.count()).toBe(4);
    expect(await lines.nth(2).innerText()).toMatch(/^Paused for \d+ sec$/);
    await app.shot('transcript');
    // A mark between filtered lines would be in the wrong place.
    await app.page().getByRole('searchbox', { name: 'Search transcript' }).fill('numbers');
    await expect.poll(() => lines.count()).toBe(1);
  });

  it('can be paused from the overlay and stopped while paused', async () => {
    const paused = await app.recordMeeting(begin, async () => {
      await recorded(2);
      const overlay = await app.overlay();
      await overlay.getByRole('button', { name: 'Pause recording' }).click();
      await app.button('Resume').waitFor();
      await app.page().waitForTimeout(2000);
      await overlay.getByRole('button', { name: 'Stop' }).click();
    });
    const session = await app.session(paused);
    expect(session.status).toBe('complete');
    expect(session.duration_seconds).toBeLessThanOrEqual(4);
    expect(session.pauses).toHaveLength(1);
    expect(session.pauses[0].seconds).toBeGreaterThanOrEqual(1);
  });

  it('keeps the marks after a restart', async () => {
    const before = await app.session(id);
    await app.restart();
    expect((await app.session(id)).pauses).toEqual(before.pauses);
  });
});
