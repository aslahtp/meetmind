import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deleteSafetyCopy, keepSafetyCopy } from '../electron/db/safety-copy';

const COPY = 'meetmind-before-4.27.1.db';
let dir: string;
let madeAt: string | undefined;
let day: number;
const logger = { info: vi.fn(), warn: vi.fn() };
const start = () => keepSafetyCopy({
  dir, logger, now: () => new Date(Date.UTC(2027, 0, 1 + day)), madeAt: { get: () => madeAt, set: (at) => { madeAt = at; } },
});
const write = (text: string) => fs.writeFileSync(path.join(dir, 'meetmind.db'), text);
const names = () => fs.readdirSync(dir).sort();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm copy é-'));
  madeAt = undefined;
  day = 0;
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('copies the file once, and deletes the copy after 30 days', () => {
  write('before');
  start();
  write('after');
  for (day of [1, 29]) start();
  expect(fs.readFileSync(path.join(dir, COPY), 'utf8')).toBe('before');
  for (day of [30, 31]) start();
  expect(names()).toEqual(['meetmind.db']);
});

it('makes none on a new install, then or later', () => {
  start();
  write('new');
  day = 1;
  start();
  expect(names()).toEqual(['meetmind.db']);
});

it('doesn’t stop the start when the copy fails, and tries again next time', () => {
  write('before');
  const copyFile = vi.spyOn(fs, 'copyFileSync').mockImplementationOnce((_from, to) => {
    fs.writeFileSync(to, 'bef');
    throw new Error('ENOSPC');
  });
  start();
  expect(names()).toEqual(['meetmind.db']);
  expect(logger.warn).toHaveBeenCalledOnce();
  copyFile.mockRestore();
  start();
  expect(fs.readFileSync(path.join(dir, COPY), 'utf8')).toBe('before');
});

it('can be deleted early, for good', () => {
  write('before');
  start();
  deleteSafetyCopy(dir);
  start();
  expect(names()).toEqual(['meetmind.db']);
});
