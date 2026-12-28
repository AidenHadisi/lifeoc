import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { prepareServices, sunday, validateService, youtubeId } from './sermons.ts'

const service = {
  summary: 'A service about patience.',
  keyTakeaways: ['Listen attentively.'],
  transcript: [{ seconds: 0, text: 'Welcome.' }, { seconds: 4, text: 'Read Psalm 23.' }],
  chapters: [{ seconds: 0, title: 'Welcome' }, { seconds: 3, title: 'Reflection' }],
  verses: [{ seconds: 4, reference: 'Psalm 23', translation: null }],
}

test('Sunday checks and the Monday fallback target the same Pacific Sunday across daylight saving and year boundaries', () => {
  assert.equal(sunday('2026-03-09T15:17:00Z'), '2026-03-08')
  assert.equal(sunday('2026-11-02T16:17:00Z'), '2026-11-01')
  assert.equal(sunday('2024-01-01T16:17:00Z'), '2023-12-31')
  assert.equal(sunday('2026-03-08T22:30:00Z'), '2026-03-08')
  assert.equal(sunday('2026-03-09T06:30:00Z'), '2026-03-08')
  assert.equal(sunday('2026-11-02T04:30:00Z'), '2026-11-01')
  assert.throws(() => sunday('2026-03-10T15:00:00Z'), /Sunday or Monday/)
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

const mockEnv = {
  GEMINI_API_KEY: 'mock',
  YOUTUBE_API_KEY: 'mock',
  PUBLIC_YOUTUBE_CHANNEL_ID: 'channel',
}

function setupPipeline(t: TestContext) {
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
}

test('Sunday waits for a public replay, saves validated Helium results and reuses them on retries, daily refreshes and pushes', async t => {
  setupPipeline(t)
  const servicesPath = '.astro/services.json'
  const path = 'src/content/sermons/sunday00001.json'
  const replay = {
    id: 'sunday00001',
    snippet: { channelId: mockEnv.PUBLIC_YOUTUBE_CHANNEL_ID, title: 'Sunday replay' },
    status: { privacyStatus: 'public', embeddable: true, uploadStatus: 'processed' },
    contentDetails: { duration: 'PT10S' },
    liveStreamingDetails: { actualStartTime: '2026-12-07T05:00:00Z', actualEndTime: '2026-12-07T05:00:10Z' },
  }
  let createdAt = '2026-12-07T16:17:00Z'
  let broadcasts = [replay]
  let finishReason = 'MAX_TOKENS'
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
    const { hostname, pathname, searchParams } = new URL(url)
    if (hostname === 'api.github.com') return Response.json({ created_at: createdAt })
    if (hostname === 'generativelanguage.googleapis.com') {
      calls++
      assert.equal(pathname, '/v1beta/models/gemini-helium:streamGenerateContent')
      assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'mock')
      const body = JSON.parse(String(init?.body))
      assert.equal(body.contents[0].parts[0].file_data.file_uri, 'https://www.youtube.com/watch?v=sunday00001')
      assert.match(body.contents[0].parts[1].text, /10 seconds long.*0 through 9,/)
      assert.equal(body.generationConfig.responseMimeType, 'application/json')
      assert.deepEqual(Object.keys(body.generationConfig.responseJsonSchema.properties).sort(), [
        'chapters', 'keyTakeaways', 'summary', 'transcript', 'verses',
      ])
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

  process.env.GITHUB_EVENT_NAME = 'push'
  await prepareServices()
  assert.equal(readFileSync(servicesPath, 'utf8'), '[]')
  process.env = {
    ...mockEnv,
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_REPOSITORY: 'org/repo',
    GITHUB_RUN_ID: '123',
    GH_TOKEN: 'mock',
  }

  broadcasts = []
  await assert.rejects(prepareServices(), /missing/)
  process.env.GITHUB_OUTPUT = 'output'
  createdAt = '2026-12-06T23:30:00Z'
  await prepareServices()
  broadcasts = [replay]
  replay.status.uploadStatus = 'uploaded'
  const end = replay.liveStreamingDetails.actualEndTime
  replay.liveStreamingDetails.actualEndTime = ''
  await prepareServices()
  replay.liveStreamingDetails.actualEndTime = end
  replay.contentDetails.duration = 'PT0S'
  await prepareServices()
  replay.contentDetails.duration = 'PT10S'
  assert.equal(readFileSync('output', 'utf8'), 'pending=true\n'.repeat(3))
  assert.equal(existsSync(path), false)
  assert.equal(calls, 0)
  createdAt = '2026-12-07T04:30:00Z'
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
    { id: replay.id, title: replay.snippet.title, date: '2026-12-06', duration: 10 },
  ])
  replay.status.uploadStatus = 'processed'
  delete process.env.GEMINI_API_KEY
  createdAt = '2026-12-07T16:17:00Z'
  await prepareServices()
  assert.equal(readFileSync('output', 'utf8'), 'pending=true\n'.repeat(3))

  delete process.env.GH_TOKEN
  process.env.DAILY_VIDEOS = 'true'
  replay.snippet.title = 'Updated replay'
  await prepareServices()
  assert.deepEqual(JSON.parse(readFileSync(servicesPath, 'utf8')), [
    { id: replay.id, title: replay.snippet.title, date: '2026-12-06', duration: 10 },
  ])

  delete process.env.DAILY_VIDEOS
  process.env.GITHUB_EVENT_NAME = 'push'
  await prepareServices()
  assert.equal(calls, 2)

  replay.contentDetails.duration = 'PT4S'
  await assert.rejects(prepareServices(), /timestamp/)
  broadcasts = []
  await prepareServices()
  assert.equal(readFileSync(servicesPath, 'utf8'), '[]')
})

test('manual URLs accept YouTube watch, live and share links only', () => {
  assert.equal(youtubeId('https://www.youtube.com/watch?t=4&v=jmGdqWNyk1g'), 'jmGdqWNyk1g')
  assert.equal(youtubeId('https://youtube.com/live/jmGdqWNyk1g?si=abc'), 'jmGdqWNyk1g')
  assert.equal(youtubeId('https://youtu.be/jmGdqWNyk1g?t=12'), 'jmGdqWNyk1g')
  for (const invalid of ['https://youtube.com.example.org/watch?v=jmGdqWNyk1g', 'https://youtu.be/short', 'https://youtube.com/watch', 'invalid']) {
    assert.throws(() => youtubeId(invalid))
  }
})

test('manual generation verifies ownership, skips duplicates and replaces only the selected service', async t => {
  setupPipeline(t)
  process.env = {
    ...mockEnv,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    YOUTUBE_URL: 'https://youtu.be/jmGdqWNyk1g',
    REGENERATE: 'false',
  }
  const modelResult = {
    verses: service.verses,
    extra: 'preserve',
    transcript: [{ text: '  Welcome.  ', speaker: 'Pastor', seconds: 0 }],
    chapters: service.chapters,
    keyTakeaways: service.keyTakeaways,
    summary: 'Version 1',
  }
  let uploadStatus = 'uploaded'
  let channelId = 'other'
  let calls = 0
  let complete = true
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
    const { hostname, pathname, searchParams } = new URL(url)
    if (hostname === 'generativelanguage.googleapis.com') {
      calls++
      const prompt = JSON.parse(String(init?.body)).contents[0].parts[0]
      assert.equal(prompt.file_data.file_uri, 'https://www.youtube.com/watch?v=jmGdqWNyk1g')
      const text = JSON.stringify({ ...modelResult, summary: 'Version ' + calls })
      return Response.json([{ candidates: [{ finishReason: complete ? 'STOP' : 'MAX_TOKENS', content: { parts: [{ text }] } }] }])
    }
    assert.equal(pathname, '/youtube/v3/videos')
    return Response.json({ items: searchParams.get('id')?.split(',').map(id => ({
      id,
      snippet: { channelId, title: 'Special service', publishedAt: '2026-12-17T02:00:00Z', liveBroadcastContent: 'none' },
      status: { privacyStatus: 'public', embeddable: true, uploadStatus },
      contentDetails: { duration: 'PT10M' },
    })) })
  })

  await assert.rejects(prepareServices(), /unavailable/)
  assert.equal(calls, 0)
  channelId = mockEnv.PUBLIC_YOUTUBE_CHANNEL_ID
  await assert.rejects(prepareServices(), /unavailable/)
  uploadStatus = 'processed'
  await prepareServices()
  const path = 'src/content/sermons/jmGdqWNyk1g.json'
  const original = readFileSync(path, 'utf8')
  assert.equal(original, JSON.stringify(modelResult, null, 2) + '\n')
  assert.equal(JSON.parse(readFileSync('.astro/services.json', 'utf8'))[0].date, '2026-12-16')
  await prepareServices()
  assert.equal(calls, 1)

  const other = 'src/content/sermons/sunday00001.json'
  writeFileSync(other, original)
  process.env.REGENERATE = 'true'
  complete = false
  await assert.rejects(prepareServices(), /did not finish/)
  assert.equal(readFileSync(path, 'utf8'), original)
  complete = true
  await prepareServices()
  assert.equal(calls, 3)
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).summary, 'Version 3')
  assert.equal(readFileSync(other, 'utf8'), original)
})
