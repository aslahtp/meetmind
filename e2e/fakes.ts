// Local stand-ins for the services a meeting goes through: a calendar feed, a notes model
// (OpenAI-compatible, for the "Custom" provider) and AssemblyAI. Nothing here leaves the computer.

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ElectronApplication } from 'playwright-core';

export interface FakeServer {
  url: string;
  close: () => Promise<void>;
}

async function serve(handler: http.RequestListener): Promise<FakeServer> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

// ── Calendar ────────────────────────────────────────────────────────────────

export interface FeedEvent {
  uid: string;
  title: string;
  /** Minutes from now. */
  start: number;
  end: number;
  description?: string;
  /** Full ATTENDEE / ORGANIZER / other property lines. */
  lines?: string[];
}

const icsTime = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString().replace(/[-:]|\.\d+/g, '');
const icsText = (text: string) => text.replace(/\\/g, '\\\\').replace(/([;,])/g, '\\$1').replace(/\n/g, '\\n');

export function serveCalendar(events: FeedEvent[]) {
  return serve((_req, res) => {
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.end([
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MeetMind//e2e//EN', 'X-WR-CALNAME:E2E calendar',
      ...events.flatMap((event) => [
        'BEGIN:VEVENT', `UID:${event.uid}`, `SUMMARY:${icsText(event.title)}`,
        `DTSTART:${icsTime(event.start)}`, `DTEND:${icsTime(event.end)}`,
        ...(event.description ? [`DESCRIPTION:${icsText(event.description)}`] : []),
        ...(event.lines || []), 'END:VEVENT',
      ]),
      'END:VCALENDAR',
    ].join('\r\n'));
  });
}

// ── Notes model ─────────────────────────────────────────────────────────────

/** Notes about whoever speaks in the prompt's transcript, with a guessed name for the second speaker. */
function notesFor(prompt: string) {
  const transcript = prompt.slice(prompt.indexOf('Here is the meeting transcript'));
  const [first, second] = [...new Set([...transcript.matchAll(/^\[[\d:]+\] ([^:]+):/gm)].map((m) => m[1]))];
  return {
    meeting_title: 'Title from the model',
    participants: [
      { label: first, name: null, role: 'Finance', identity_confidence: 'unknown' },
      { label: second, name: second.startsWith('Speaker') ? 'Mira' : second, role: null, identity_confidence: 'inferred' },
    ],
    attendees: [first, second],
    status_update: `${first} opened the budget review.`,
    topics: [{ heading: 'Budget', summary: `${first} asked about hiring. ${second.startsWith('Speaker') ? 'Mira' : second} agreed.`, options_discussed: [], decision: null, open_questions: [] }],
    action_items: [{ task: `Send the numbers to ${second}`, owner: first, priority: 'high' }],
    notable_mentions: [`${first}0 is not a speaker`],
    sentiment: 'positive',
  };
}

export async function serveNotesModel() {
  const prompts: string[] = [];
  const server = await serve((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const request = JSON.parse(body) as { messages: Array<{ role: string; content: string }> };
      const prompt = request.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
      prompts.push(prompt);
      res.setHeader('Content-Type', 'text/event-stream');
      const send = (choice: object) => res.write(`data: ${JSON.stringify({ id: 'e2e', choices: [{ index: 0, ...choice }] })}\n\n`);
      for (const part of JSON.stringify(notesFor(prompt)).match(/[\s\S]{1,80}/g) || []) send({ delta: { content: part }, finish_reason: null });
      send({ delta: {}, finish_reason: 'stop' });
      res.end('data: [DONE]\n\n');
    });
  });
  return { ...server, baseUrl: `${server.url}/v1`, prompts };
}

// ── AssemblyAI ──────────────────────────────────────────────────────────────

const UTTERANCES = [
  { speaker: 'A', start: 200, end: 1500, text: 'Let us start with the budget for the fourth quarter.' },
  { speaker: 'B', start: 1600, end: 2600, text: 'Two hires are planned, and the offers go out on Monday.' },
  { speaker: 'A', start: 2700, end: 3400, text: 'Good, I will send the numbers.' },
];

/**
 * Answers AssemblyAI's API inside the app's main process, where its SDK calls `fetch`, and refuses
 * every other host that isn't this computer, so a run can never reach a real service.
 */
export async function fakeAssemblyAI(app: ElectronApplication) {
  await app.evaluate((_electron, utterances) => {
    const realFetch = globalThis.fetch;
    const json = (data: object) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === '127.0.0.1') return realFetch(input, init);
      if (url.hostname !== 'api.assemblyai.com') throw new Error(`Blocked by the end-to-end test: ${url.hostname}`);
      if (url.pathname === '/v2/upload') return json({ upload_url: 'https://cdn.assemblyai.com/upload/e2e' });
      const transcript = { id: 'e2e', status: 'completed', text: utterances.map((u) => u.text).join(' '), utterances };
      return json(init?.method === 'POST' ? { id: 'e2e', status: 'queued' } : transcript);
    };
  }, UTTERANCES);
}
