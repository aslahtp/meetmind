// macOS reads for meeting detection, the counterpart of win32.ts with the same readers, via koffi
// FFI (no compiled addon):
// - readMicUsers()       apps recording from an input device, from Core Audio's process list
//                        (macOS 14+), as macAppId()s. Needs no permission.
// - listVisibleWindows() windows of supported apps with their titles, from CoreGraphics. macOS
//                        leaves titles out without the Screen & System Audio Recording permission,
//                        so without it this returns [] and only the Zoom and Teams apps are
//                        detected. Read only while a supported app is on the mic; never prompts.
// koffi is loaded lazily so requiring this file never touches native code; on any failure the
// readers return [] and `isAvailable()` reports false.
//
// Core Foundation ownership: what a "Copy" function or a Core Audio property returns is ours to
// release; what a "Get" function returns is borrowed and dies with its container.

import type { TypeObject } from 'koffi' with { 'resolution-mode': 'require' };
import type { Bounds } from '../shared/overlay';
import { errorMessage } from '../utils/errors';
import { CORE_GRAPHICS, screenCaptureAccess } from '../utils/core-graphics';
import { isMeetingCapable, macAppId, macWindowApp, type MicUsers, type WindowInfo } from './meeting-rules';

type Koffi = typeof import('koffi', { with: { 'resolution-mode': 'require' } });

/** A Core Foundation object or other opaque pointer: only ever passed back to the API. */
type Ref = unknown;

/** What a koffi `_Out_`/`_Inout_` pointer argument takes: a one-element array that koffi fills in. */
type OutValue<T> = T[];

interface PropertyAddress {
  selector: number;
  scope: number;
  element: number;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The CoreAudio/CoreFoundation/CoreGraphics functions this file binds, typed as koffi converts them. */
interface MacApi {
  koffi: Koffi;
  AudioObjectGetPropertyDataSize(id: number, address: PropertyAddress, qualifierSize: number, qualifier: null, size: OutValue<number>): number;
  AudioObjectGetPropertyData(id: number, address: PropertyAddress, qualifierSize: number, qualifier: null, size: OutValue<number>, data: Buffer): number;
  CFRelease(ref: Ref): void;
  CFStringGetLength(ref: Ref): number;
  CFStringGetCString(ref: Ref, buf: Buffer, size: number, encoding: number): number;
  CFNumberGetValue(ref: Ref, type: number, out: OutValue<number>): number;
  CFArrayGetCount(ref: Ref): number;
  CFArrayGetValueAtIndex(ref: Ref, index: number): Ref | null;
  CFDictionaryGetValue(ref: Ref, key: Ref): Ref | null;
  CGWindowListCopyWindowInfo(options: number, relativeTo: number): Ref | null;
  CGRectMakeWithDictionaryRepresentation(dict: Ref, rect: Rect): boolean;
  /** CFString constants naming the fields of a window's description. */
  keys: Record<'name' | 'ownerName' | 'layer' | 'bounds', Ref>;
  pointer: TypeObject;
}

const CORE_AUDIO = '/System/Library/Frameworks/CoreAudio.framework/CoreAudio';
const CORE_FOUNDATION = '/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation';

/** Core Audio names its properties with four-character codes. */
const fourCC = (code: string) => Buffer.from(code, 'latin1').readUInt32BE(0);

// AudioHardware.h
const SYSTEM_OBJECT = 1;
const SCOPE_GLOBAL = fourCC('glob');
const PROCESS_OBJECT_LIST = fourCC('prs#');    // kAudioHardwarePropertyProcessObjectList
const PROCESS_PID = fourCC('ppid');            // kAudioProcessPropertyPID
const PROCESS_BUNDLE_ID = fourCC('pbid');      // kAudioProcessPropertyBundleID
const PROCESS_RUNNING_INPUT = fourCC('piri');  // kAudioProcessPropertyIsRunningInput

// CFString.h, CFNumber.h, CGWindow.h
const CF_UTF8 = 0x08000100;
const CF_NUMBER_SINT32 = 3;
const WINDOW_LIST_ALL = 0;                     // full-screen windows on other Spaces too
const WINDOW_LIST_EXCLUDE_DESKTOP = 1 << 4;
const NORMAL_WINDOW_LAYER = 0;

let api: MacApi | null = null;
let loadError: Error | null = null;
let supportedAppOnMic = false;   // as of the last readMicUsers()

function load(): MacApi | null {
  if (api || loadError) return api;
  if (process.platform !== 'darwin') {
    loadError = new Error('This backend is macOS-only');
    return null;
  }
  try {
    const koffi: Koffi = require('koffi');
    const audio = koffi.load(CORE_AUDIO);
    const cf = koffi.load(CORE_FOUNDATION);
    const cg = koffi.load(CORE_GRAPHICS);
    const pointer = koffi.type('void *');
    // An exported CFStringRef constant: the symbol is the variable holding the reference.
    const constant = (name: string): Ref => koffi.decode(cg.symbol(name), pointer);

    koffi.struct('MM_AudioAddress', { selector: 'uint32', scope: 'uint32', element: 'uint32' });
    koffi.struct('MM_CGRect', { x: 'double', y: 'double', width: 'double', height: 'double' });

    api = {
      koffi,
      AudioObjectGetPropertyDataSize: audio.func('int32 AudioObjectGetPropertyDataSize(uint32 id, MM_AudioAddress *address, uint32 qualifierSize, void *qualifier, _Out_ uint32 *size)'),
      AudioObjectGetPropertyData: audio.func('int32 AudioObjectGetPropertyData(uint32 id, MM_AudioAddress *address, uint32 qualifierSize, void *qualifier, _Inout_ uint32 *size, void *data)'),
      CFRelease: cf.func('void CFRelease(void *ref)'),
      CFStringGetLength: cf.func('long CFStringGetLength(void *ref)'),
      CFStringGetCString: cf.func('uint8 CFStringGetCString(void *ref, void *buf, long size, uint32 encoding)'),
      CFNumberGetValue: cf.func('uint8 CFNumberGetValue(void *ref, long type, _Out_ int32 *out)'),
      CFArrayGetCount: cf.func('long CFArrayGetCount(void *ref)'),
      CFArrayGetValueAtIndex: cf.func('void *CFArrayGetValueAtIndex(void *ref, long index)'),
      CFDictionaryGetValue: cf.func('void *CFDictionaryGetValue(void *ref, void *key)'),
      CGWindowListCopyWindowInfo: cg.func('void *CGWindowListCopyWindowInfo(uint32 options, uint32 relativeTo)'),
      CGRectMakeWithDictionaryRepresentation: cg.func('bool CGRectMakeWithDictionaryRepresentation(void *dict, _Out_ MM_CGRect *rect)'),
      keys: {
        name: constant('kCGWindowName'),
        ownerName: constant('kCGWindowOwnerName'),
        layer: constant('kCGWindowLayer'),
        bounds: constant('kCGWindowBounds'),
      },
      pointer,
    };
  } catch (err) {
    loadError = err instanceof Error ? err : new Error(errorMessage(err));
    api = null;
  }
  return api;
}

// For the readers below, which only run once load() has succeeded.
function loaded(): MacApi {
  const loadedApi = load();
  if (!loadedApi) throw loadError || new Error('macOS API not loaded');
  return loadedApi;
}

function isAvailable(): boolean {
  return !!load();
}

function getLoadError(): Error | null {
  load();
  return loadError;
}

/** The text of a borrowed CFString, or '' for a missing one. */
function readString(ref: Ref | null): string {
  if (!ref) return '';
  const { CFStringGetLength, CFStringGetCString } = loaded();
  const buf = Buffer.alloc(CFStringGetLength(ref) * 3 + 1);   // UTF-8 takes at most 3 bytes per UTF-16 unit
  if (!CFStringGetCString(ref, buf, buf.length, CF_UTF8)) return '';
  return buf.toString('utf8', 0, buf.indexOf(0));
}

// ── Microphone ──────────────────────────────────────────────────────────────

const property = (selector: number): PropertyAddress => ({ selector, scope: SCOPE_GLOBAL, element: 0 });

/** A property's raw bytes; throws with Core Audio's status code when it can't be read. */
function readProperty(id: number, selector: number, bytes: number): Buffer {
  const data = Buffer.alloc(bytes);
  const size = [bytes];
  const status = loaded().AudioObjectGetPropertyData(id, property(selector), 0, null, size, data);
  if (status !== 0) throw new Error(`Core Audio property failed (${status})`);
  return data.subarray(0, size[0]);
}

function listAudioProcesses(): number[] {
  const size = [0];
  const status = loaded().AudioObjectGetPropertyDataSize(SYSTEM_OBJECT, property(PROCESS_OBJECT_LIST), 0, null, size);
  if (status !== 0) throw new Error(`Core Audio process list failed (${status})`);
  if (!size[0]) return [];
  const data = readProperty(SYSTEM_OBJECT, PROCESS_OBJECT_LIST, size[0]);
  return Array.from({ length: Math.floor(data.length / 4) }, (_, i) => data.readUInt32LE(i * 4));
}

function readBundleId(id: number): string {
  const { koffi, CFRelease, pointer } = loaded();
  const data = readProperty(id, PROCESS_BUNDLE_ID, koffi.sizeof(pointer));
  const ref: Ref | null = koffi.decode(data, pointer);
  if (!ref) return '';   // a command-line tool has none
  try {
    return readString(ref);
  } finally {
    CFRelease(ref);
  }
}

// Ids of the apps recording from any input device. Throws if the process list itself can't be
// read; a process that ends mid-read is only skipped.
function listInputApps(): string[] {
  const ids = new Set<string>();
  for (const process_ of listAudioProcesses()) {
    try {
      if (readProperty(process_, PROCESS_RUNNING_INPUT, 4).readUInt32LE(0) === 0) continue;
      if (readProperty(process_, PROCESS_PID, 4).readInt32LE(0) === process.pid) continue;
      const id = macAppId(readBundleId(process_));
      if (id) ids.add(id);
    } catch {
      // the process went away
    }
  }
  return [...ids];
}

/** { sessions, registry, sessionsError }, the shape win32.readMicUsers() returns; registry is always empty. */
function readMicUsers(): MicUsers {
  const result: MicUsers = { sessions: [], registry: [], sessionsError: null };
  if (!load()) return result;
  try {
    result.sessions = listInputApps();
  } catch (err) {
    result.sessionsError = errorMessage(err);
  }
  supportedAppOnMic = result.sessions.some(isMeetingCapable);
  return result;
}

// ── Windows ─────────────────────────────────────────────────────────────────

/** Whether macOS lets MeetMind read other apps' window titles. Never prompts. */
function canReadTitles(): boolean {
  const access = screenCaptureAccess();
  return !!access && access.preflight();
}

/** One entry of the window list, before macOS app names are mapped to ids. */
interface RawWindow {
  owner: string;
  title: string;
  layer: number;
  bounds: Bounds | null;
}

function readWindow(info: Ref): RawWindow {
  const { keys, CFDictionaryGetValue, CFNumberGetValue, CGRectMakeWithDictionaryRepresentation } = loaded();
  const layer = [0];
  const layerRef = CFDictionaryGetValue(info, keys.layer);
  if (layerRef) CFNumberGetValue(layerRef, CF_NUMBER_SINT32, layer);

  // Already in points, as Electron places windows.
  let bounds: Bounds | null = null;
  const boundsRef = CFDictionaryGetValue(info, keys.bounds);
  const rect = {} as Rect;   // koffi fills in the _Out_ struct
  if (boundsRef && CGRectMakeWithDictionaryRepresentation(boundsRef, rect)) {
    bounds = {
      x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height),
    };
  }
  return {
    owner: readString(CFDictionaryGetValue(info, keys.ownerName)),
    title: readString(CFDictionaryGetValue(info, keys.name)),
    layer: layer[0],
    bounds,
  };
}

function readWindowList(): RawWindow[] {
  const { CGWindowListCopyWindowInfo, CFArrayGetCount, CFArrayGetValueAtIndex, CFRelease } = loaded();
  const list = CGWindowListCopyWindowInfo(WINDOW_LIST_ALL | WINDOW_LIST_EXCLUDE_DESKTOP, 0);
  if (!list) return [];
  try {
    const windows: RawWindow[] = [];
    const count = CFArrayGetCount(list);
    for (let i = 0; i < count; i++) {
      const info = CFArrayGetValueAtIndex(list, i);
      if (info) windows.push(readWindow(info));
    }
    return windows;
  } finally {
    CFRelease(list);
  }
}

function listVisibleWindows(): WindowInfo[] {
  if (!supportedAppOnMic || !load() || !canReadTitles()) return [];
  try {
    return readWindowList()
      .filter((w) => w.title && w.layer === NORMAL_WINDOW_LAYER)
      .map((w) => ({ exe: macWindowApp(w.owner), title: w.title, bounds: w.bounds }))
      .filter((w) => w.exe);
  } catch {
    return [];
  }
}

/**
 * For the smoke test: exercises every binding whatever is running, and looks for MeetMind's own
 * window titled `ownTitle` (macOS shows an app its own titles without the permission).
 */
function probe(ownTitle: string) {
  const processes = listAudioProcesses();
  let bundleIds = 0;
  for (const id of processes) {
    try { if (readBundleId(id)) bundleIds += 1; } catch { /* the process went away */ }
  }
  const windows = readWindowList();
  return {
    audioProcesses: processes.length,
    bundleIds,
    windows: windows.length,
    ownWindow: windows.find((w) => w.title === ownTitle)?.bounds ?? null,
    canReadTitles: canReadTitles(),
  };
}

export { isAvailable, getLoadError, readMicUsers, listVisibleWindows, probe };
