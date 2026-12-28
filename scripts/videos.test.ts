import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { refreshVideos } from './videos.ts'

test('refresh looks up only unseen uploads, retries processing clips and preserves the feed on failure', async t => {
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
  const path = 'src/data/videos.json'
  mkdirSync('src/data', { recursive: true })
  writeFileSync(path, '[]')
  const snapshot = () => readFileSync(path, 'utf8')
  let recent = uploads
  let httpStatus = 200
  const lookups: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const { pathname, searchParams } = new URL(url)
    if (pathname === '/youtube/v3/channels') {
      return Response.json({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'playlist' } } }] })
    }
    if (pathname === '/youtube/v3/playlistItems') {
      assert.equal(searchParams.get('playlistId'), 'playlist')
      assert.equal(searchParams.get('maxResults'), '10')
      return Response.json({ items: recent.map(({ id }) => ({ contentDetails: { videoId: id } })) })
    }
    assert.equal(pathname, '/youtube/v3/videos')
    const ids = searchParams.get('id')!
    lookups.push(ids)
    const items = recent.filter(video => ids.split(',').includes(video.id))
    return Response.json({ items }, { status: httpStatus })
  })

  await refreshVideos()
  const saved = snapshot()
  assert.deepEqual(JSON.parse(saved), [replay, clip, uploads[2]].map(({ id, snippet }) => ({
    id, title: snippet.title, publishedAt: snippet.publishedAt, thumbnail, isLivestream: id !== clip.id,
  })))

  recent = [replay, clip]
  await refreshVideos()
  assert.equal(lookups.length, 1)
  assert.equal(snapshot(), saved)

  const delayed = uploads[5]
  recent = [replay, delayed, clip]
  httpStatus = 503
  await assert.rejects(refreshVideos(), /HTTP 503/)
  assert.equal(snapshot(), saved)

  httpStatus = 200
  delayed.status.uploadStatus = 'processed'
  await refreshVideos()
  assert.equal(lookups.at(-1), delayed.id)
  assert.deepEqual(JSON.parse(snapshot()).map((video: { id: string }) => video.id), [replay.id, clip.id, uploads[2].id, delayed.id])
})
