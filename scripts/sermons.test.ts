import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseSrt, prepareServices, resolveNotes, sunday } from './sermons.ts'

const srt = `1
00:00:01,125 --> 00:00:03,000
Welcome, everyone.

2
00:00:02,500 --> 00:00:04,000
Let's read.

3
00:00:09,000 --> 00:00:10,000
A long pause.`

test('captions retain overlapping cues, fractional seconds and silence gaps', () => {
  assert.deepEqual(parseSrt(srt.replaceAll('\n', '\r\n'), 10), [
    { seconds: 1.125, text: 'Welcome, everyone.' },
    { seconds: 2.5, text: 'Let\'s read.' },
    { seconds: 9, text: 'A long pause.' },
  ])
})

test('captions reject missing text, malformed or disordered times and times beyond the replay', () => {
  for (const text of [
    '',
    srt.replace('Welcome, everyone.', ''),
    srt.replace('00:00:01,125', '00:00:01.125'),
    srt.replace('00:00:02,500', '00:00:00,500'),
    srt.replace('00:00:10,000', '00:00:10,001'),
  ]) {
    assert.throws(() => parseSrt(text, 10), /YouTube/)
  }
})

test('schedule reruns keep the Sunday date across Pacific midnight and daylight saving transitions', () => {
  assert.equal(sunday('2026-03-09T02:17:00Z', false), '2026-03-08')
  assert.equal(sunday('2026-03-09T15:17:00Z', true), '2026-03-08')
  assert.equal(sunday('2026-11-02T03:17:00Z', false), '2026-11-01')
  assert.equal(sunday('2026-11-02T16:17:00Z', true), '2026-11-01')
  assert.throws(() => sunday('2026-03-08T07:00:00Z', false), /Pacific calendar day/)
})

test('notes resolve numbered cue anchors and allow zero scripture citations', () => {
  const cues = parseSrt(srt, 10)
  const notes = {
    summary: 'A service about patience.',
    keyTakeaways: ['Listen attentively.'],
    chapters: [{ cue: 1, title: 'Welcome' }, { cue: 3, title: 'Reflection' }],
    verses: [],
  }
  assert.deepEqual(resolveNotes(notes, cues), {
    summary: notes.summary,
    keyTakeaways: notes.keyTakeaways,
    chapters: [{ seconds: 1.125, title: 'Welcome' }, { seconds: 9, title: 'Reflection' }],
    verses: [],
  })
  assert.throws(() => resolveNotes({ ...notes, keyTakeaways: [] }, cues), /Incomplete/)
  assert.throws(() => resolveNotes({ ...notes, chapters: notes.chapters.toReversed() }, cues), /chapter anchor/)
  assert.throws(() => resolveNotes({
    ...notes,
    verses: [{ cue: 4, reference: 'Psalm 23', translation: null }],
  }, cues), /scripture reference or anchor/)
})

test('the pipeline publishes exactly one unambiguous completed service and refreshes it on later builds', async t => {
  const cwd = process.cwd()
  const dir = mkdtempSync(join(tmpdir(), 'sermons-'))
  const previousEnv = process.env
  process.chdir(dir)
  t.after(() => {
    process.chdir(cwd)
    process.env = previousEnv
    rmSync(dir, { recursive: true })
  })
  process.env = {}
  const servicesPath = '.astro/services.json'
  const notesPath = 'src/content/sermons/sunday00001.json'
  const replay = {
    id: 'sunday00001',
    snippet: { channelId: 'channel', title: 'Sunday replay' },
    status: { privacyStatus: 'public', embeddable: true, uploadStatus: 'processed' },
    contentDetails: { duration: 'PT10S' },
    liveStreamingDetails: { actualStartTime: '2026-12-07T05:00:00Z', actualEndTime: '2026-12-07T05:00:10Z' },
  }
  const modelNotes = {
    summary: 'A service about patience.',
    keyTakeaways: ['Listen attentively.'],
    chapters: [{ cue: 1, title: 'Welcome' }],
    verses: [{ cue: 3, reference: 'Psalm 23', translation: null }],
  }
  let broadcasts = [replay]
  let captionsAvailable = false
  let currentSrt = srt
  let modelStatus = 'incomplete'
  let modelRequests = 0
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
    const { hostname, pathname, searchParams } = new URL(url)
    if (hostname === 'api.github.com') {
      assert.equal(pathname, '/repos/org/repo/actions/runs/123')
      return Response.json({ created_at: '2026-12-07T16:17:00Z' })
    }
    if (hostname === 'oauth2.googleapis.com') {
      assert.equal(init?.method, 'POST')
      return Response.json({ access_token: 'oauth' })
    }
    if (hostname === 'api.openai.com') {
      modelRequests++
      const body = JSON.parse(String(init?.body))
      assert.equal(body.model, 'gpt-6-luna')
      assert.equal(body.store, false)
      assert.equal(body.text.format.strict, true)
      assert.deepEqual(JSON.parse(body.input), [
        { cue: 1, text: 'Welcome, everyone.' },
        { cue: 2, text: "Let's read." },
        { cue: 3, text: 'A long pause.' },
      ])
      return Response.json({
        status: modelStatus,
        output: [{ type: 'message', status: modelStatus, content: [
          { type: 'output_text', text: JSON.stringify(modelNotes) },
        ] }],
      })
    }
    assert.equal(hostname, 'www.googleapis.com')
    switch (pathname) {
      case '/youtube/v3/search':
        assert.equal(searchParams.get('eventType'), 'completed')
        return Response.json({ items: [...broadcasts, ...broadcasts].map(({ id }) => ({ id: { videoId: id } })) })
      case '/youtube/v3/videos': {
        const ids = searchParams.get('id')?.split(',') ?? []
        assert.equal(ids.length, new Set(ids).size)
        return Response.json({ items: broadcasts.filter(({ id }) => ids.includes(id)) })
      }
      case '/youtube/v3/captions':
        assert.equal(init?.headers && new Headers(init.headers).get('Authorization'), 'Bearer oauth')
        return Response.json({ items: captionsAvailable ? [
          { id: 'asr', snippet: { trackKind: 'ASR', language: 'en-US', status: 'serving' } },
        ] : [] })
      case '/youtube/v3/captions/asr':
        assert.equal(searchParams.get('tfmt'), 'srt')
        return new Response(currentSrt)
      default:
        throw new Error('Unexpected request')
    }
  })

  await prepareServices()
  assert.equal(readFileSync(servicesPath, 'utf8'), '[]')
  process.env.SERMONS_ENABLED = 'true'
  await prepareServices()
  assert.equal(readFileSync(servicesPath, 'utf8'), '[]')

  Object.assign(process.env, {
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_REPOSITORY: 'org/repo',
    GITHUB_RUN_ID: '123',
    SERMONS_SCHEDULE: '17 8 * * 1',
    GH_TOKEN: 'mock',
    OPENAI_API_KEY: 'mock',
    PUBLIC_GOOGLE_API_KEY: 'mock',
    PUBLIC_YOUTUBE_CHANNEL_ID: 'channel',
    YOUTUBE_CLIENT_ID: 'mock',
    YOUTUBE_CLIENT_SECRET: 'mock',
    YOUTUBE_REFRESH_TOKEN: 'mock',
  })

  broadcasts = [replay, { ...replay, id: 'sunday00002' }]
  await assert.rejects(prepareServices(), /Multiple completed broadcasts/)
  broadcasts = [replay]
  await assert.rejects(prepareServices(), /captions are still unavailable/)
  captionsAvailable = true
  await assert.rejects(prepareServices(), /did not complete sermon notes/)
  assert.equal(existsSync(notesPath), false)
  assert.equal(readFileSync(servicesPath, 'utf8'), '[]')

  modelStatus = 'completed'
  await prepareServices()
  const savedNotes = readFileSync(notesPath, 'utf8')
  assert.deepEqual(JSON.parse(savedNotes), {
    summary: modelNotes.summary,
    keyTakeaways: modelNotes.keyTakeaways,
    chapters: [{ seconds: 1.125, title: 'Welcome' }],
    verses: [{ seconds: 9, reference: 'Psalm 23', translation: null }],
  })
  assert.deepEqual(JSON.parse(readFileSync(servicesPath, 'utf8')), [{
    id: replay.id,
    title: replay.snippet.title,
    date: '2026-12-06',
    transcript: parseSrt(srt, 10),
  }])
  // Deployment failed after saving notes. Rerunning the scheduled job reuses the notes.
  await prepareServices()
  assert.equal(modelRequests, 2)
  assert.equal(readFileSync(notesPath, 'utf8'), savedNotes)

  process.env.GITHUB_EVENT_NAME = 'push'
  delete process.env.OPENAI_API_KEY
  await prepareServices()
  assert.equal(JSON.parse(readFileSync(servicesPath, 'utf8')).length, 1)
  assert.equal(modelRequests, 2)

  broadcasts = [{ ...replay, contentDetails: { duration: 'PT8S' } }]
  currentSrt = srt.split('\n\n3')[0]
  await assert.rejects(prepareServices(), /Saved timestamps fall outside the current replay: sunday00001/)

  broadcasts = []
  await prepareServices()
  assert.equal(readFileSync(servicesPath, 'utf8'), '[]')
})
