import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { prepareServices, sunday, validateService } from './sermons.ts'

const service = {
  summary: 'A service about patience.',
  keyTakeaways: ['Listen attentively.'],
  transcript: [{ seconds: 0, text: 'Welcome.' }, { seconds: 4, text: 'Read Psalm 23.' }],
  chapters: [{ seconds: 0, title: 'Welcome' }, { seconds: 3, title: 'Reflection' }],
  verses: [{ seconds: 4, reference: 'Psalm 23', translation: null }],
}

test('Monday runs use the preceding Pacific Sunday across daylight saving and year boundaries', () => {
  assert.equal(sunday('2026-03-09T15:17:00Z'), '2026-03-08')
  assert.equal(sunday('2026-11-02T16:17:00Z'), '2026-11-01')
  assert.equal(sunday('2024-01-01T16:17:00Z'), '2023-12-31')
  assert.throws(() => sunday('2026-03-09T06:30:00Z'), /Monday/)
})

test('scripture is optional and multiple passages can share a timestamp', () => {
  validateService({ ...service, verses: [] }, 5)
  validateService({ ...service, verses: [...service.verses, { seconds: 4, reference: 'Psalm 24', translation: 'ESV' }] }, 5)
})

test('empty, unordered or out-of-range results cannot publish', () => {
  for (const invalid of [
    { summary: ' ' }, { keyTakeaways: [] }, { transcript: [] },
    { transcript: [{ seconds: 0, text: '' }] },
    { chapters: service.chapters.toReversed() },
    { verses: [{ ...service.verses[0], seconds: 5 }] },
    { transcript: [{ seconds: 8327, text: 'Beyond the end.' }] },
    { chapters: [{ seconds: -1, title: 'Welcome' }] },
  ]) assert.throws(() => validateService({ ...service, ...invalid }, 5))
})

test('Monday processes one public replay, saves validated Helium results and reuses them on retries and pushes', async t => {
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
  const path = 'src/content/sermons/sunday00001.json'
  const replay = {
    id: 'sunday00001',
    snippet: { channelId: 'channel', title: 'Sunday replay' },
    status: { privacyStatus: 'public', embeddable: true, uploadStatus: 'processed' },
    contentDetails: { duration: 'PT10S' },
    liveStreamingDetails: { actualStartTime: '2026-12-07T05:00:00Z', actualEndTime: '2026-12-07T05:00:10Z' },
  }
  let broadcasts = [replay]
  let finishReason = 'MAX_TOKENS'
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
    const { hostname, pathname, searchParams } = new URL(url)
    if (hostname === 'api.github.com') return Response.json({ created_at: '2026-12-07T16:17:00Z' })
    if (hostname === 'generativelanguage.googleapis.com') {
      calls++
      assert.equal(pathname, '/v1beta/models/gemini-helium:streamGenerateContent')
      assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'mock')
      const body = JSON.parse(String(init?.body))
      assert.equal(body.contents[0].parts[0].file_data.file_uri, 'https://www.youtube.com/watch?v=sunday00001')
      assert.equal(body.generationConfig.responseMimeType, 'application/json')
      const output = JSON.stringify(service)
      return Response.json([
        { candidates: [{ content: { parts: [{ thought: true, text: 'ignore' }, { text: output.slice(0, 20) }] } }] },
        { candidates: [{ finishReason, content: { parts: [{ text: output.slice(20) }] } }] },
      ])
    }
    assert.equal(hostname, 'www.googleapis.com')
    if (pathname === '/youtube/v3/search') {
      assert.equal(searchParams.get('eventType'), 'completed')
      return Response.json({ items: broadcasts.map(({ id }) => ({ id: { videoId: id } })) })
    }
    assert.equal(pathname, '/youtube/v3/videos')
    const ids = searchParams.get('id')?.split(',') ?? []
    return Response.json({ items: broadcasts.filter(({ id }) => ids.includes(id)) })
  })

  await prepareServices()
  assert.equal(readFileSync(servicesPath, 'utf8'), '[]')
  Object.assign(process.env, {
    SERMONS_ENABLED: 'true',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_REPOSITORY: 'org/repo',
    GITHUB_RUN_ID: '123',
    GH_TOKEN: 'mock',
    GEMINI_API_KEY: 'mock',
    PUBLIC_GOOGLE_API_KEY: 'mock',
    PUBLIC_YOUTUBE_CHANNEL_ID: 'channel',
  })

  broadcasts = []
  await assert.rejects(prepareServices(), /missing/)
  broadcasts = [replay, { ...replay, id: 'sunday00002' }]
  await assert.rejects(prepareServices(), /Multiple completed broadcasts/)
  broadcasts = [replay]
  replay.status.embeddable = false
  await assert.rejects(prepareServices(), /unavailable/)
  assert.equal(calls, 0)
  replay.status.embeddable = true
  await assert.rejects(prepareServices(), /did not finish/)
  assert.equal(existsSync(path), false)

  finishReason = 'STOP'
  await prepareServices()
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), service)
  assert.deepEqual(JSON.parse(readFileSync(servicesPath, 'utf8')), [
    { id: replay.id, title: replay.snippet.title, date: '2026-12-06' },
  ])
  delete process.env.GEMINI_API_KEY
  await prepareServices()
  process.env.GITHUB_EVENT_NAME = 'push'
  await prepareServices()
  assert.equal(calls, 2)

  replay.contentDetails.duration = 'PT4S'
  await assert.rejects(prepareServices(), /timestamp/)
  broadcasts = []
  await prepareServices()
  assert.equal(readFileSync(servicesPath, 'utf8'), '[]')
})
