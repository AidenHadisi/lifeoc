import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { refreshVideos } from './videos.ts'

test('refresh batches distinct uploads and preserves the previous snapshot on failure', async t => {
  const cwd = process.cwd()
  const env = process.env
  const dir = mkdtempSync(join(tmpdir(), 'videos-'))
  process.chdir(dir)
  process.env = { YOUTUBE_API_KEY: 'mock', PUBLIC_YOUTUBE_CHANNEL_ID: 'channel' }
  t.after(() => {
    process.chdir(cwd)
    process.env = env
    rmSync(dir, { recursive: true })
  })

  const thumbnail = 'https://i.ytimg.com/vi/example/hqdefault.jpg'
  const snippet = {
    channelId: 'channel', title: 'Upload', publishedAt: '2026-12-01T12:00:00Z',
    liveBroadcastContent: 'none', thumbnails: { high: { url: thumbnail } },
  }
  const status = { privacyStatus: 'public', uploadStatus: 'processed', embeddable: true }
  const clip = { id: 'clip0000001', snippet, status }
  const replay = {
    id: 'clip0000002', status, snippet: { ...snippet, publishedAt: '2026-12-02T12:00:00Z' },
    liveStreamingDetails: { actualEndTime: '2026-12-02T13:00:00Z' },
  }
  const uploads = [
    clip, replay,
    { id: 'clip0000003', snippet: { ...snippet, liveBroadcastContent: 'live' }, status },
    { id: 'clip0000004', snippet, status: { ...status, privacyStatus: 'unlisted' } },
    { id: 'clip0000005', snippet, status: { ...status, embeddable: false } },
    { id: 'clip0000006', snippet, status: { ...status, uploadStatus: 'uploaded' } },
  ]
  let items = uploads
  let httpStatus = 200
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    const { pathname, searchParams } = url
    assert.equal(url.hostname, 'www.googleapis.com')
    if (pathname === '/youtube/v3/channels') {
      assert.equal(searchParams.get('id'), 'channel')
      return Response.json({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'playlist' } } }] })
    }
    if (pathname === '/youtube/v3/playlistItems') {
      assert.equal(searchParams.get('playlistId'), 'playlist')
      assert.equal(searchParams.get('maxResults'), '50')
      return Response.json({ items: [...uploads, clip].map(({ id }) => ({ contentDetails: { videoId: id } })) })
    }
    assert.equal(pathname, '/youtube/v3/videos')
    assert.equal(searchParams.get('id'), uploads.map(v => v.id).join(','))
    assert.match(searchParams.get('part')!, /liveStreamingDetails/)
    return Response.json({ items }, { status: httpStatus })
  })

  const snapshot = () => readFileSync('src/data/videos.json', 'utf8')
  await refreshVideos()
  const saved = snapshot()
  assert.deepEqual(JSON.parse(saved), [replay, clip, uploads[2]].map(({ id, snippet }) => ({
    id, title: snippet.title, publishedAt: snippet.publishedAt, thumbnail, isLivestream: id !== clip.id,
  })))
  await refreshVideos()
  assert.equal(snapshot(), saved)

  items = [clip, { ...replay, snippet: { ...snippet, publishedAt: 'invalid' } }]
  await assert.rejects(refreshVideos(), /metadata/)
  assert.equal(snapshot(), saved)
  items = []
  await assert.rejects(refreshVideos(), /No playable/)
  assert.equal(snapshot(), saved)
  httpStatus = 503
  await assert.rejects(refreshVideos(), /HTTP 503/)
  assert.equal(snapshot(), saved)
})
