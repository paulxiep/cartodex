// getBytes range validation against a local mock server (no network): a 206 must carry exactly the
// requested interval, checked before the body is buffered. The first case reproduces the review
// finding: a one-byte suffix request answered with a 206 naming a different, larger interval.

import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { getBytes } from '../../scripts/sources/_shared'

const RESOURCE = Uint8Array.from({ length: 1000 }, (_, i) => i % 251)
const TOTAL = RESOURCE.length

interface Reply {
  status: number
  contentRange?: string
  /** body bytes [start, end) of RESOURCE */
  body: [number, number]
  /** send without Content-Length (chunked), so only the buffered length can catch a mismatch */
  chunked?: boolean
}

// Each path names a scripted reply; `served` records how many body bytes the server wrote.
const REPLIES: Record<string, Reply> = {
  '/suffix-wrong-interval': { status: 206, contentRange: `bytes 0-127/${TOTAL}`, body: [0, 128] },
  '/suffix-ok': { status: 206, contentRange: `bytes ${TOTAL - 1}-${TOTAL - 1}/${TOTAL}`, body: [TOTAL - 1, TOTAL] },
  '/closed-ok': { status: 206, contentRange: `bytes 10-19/${TOTAL}`, body: [10, 20] },
  '/closed-shifted': { status: 206, contentRange: `bytes 11-20/${TOTAL}`, body: [11, 21] },
  '/closed-truncated-at-end': { status: 206, contentRange: `bytes 990-999/${TOTAL}`, body: [990, 1000] },
  '/closed-short-not-at-end': { status: 206, contentRange: `bytes 10-14/${TOTAL}`, body: [10, 15] },
  '/no-content-range': { status: 206, body: [10, 20] },
  '/body-longer-than-interval': { status: 206, contentRange: `bytes 10-19/${TOTAL}`, body: [10, 40], chunked: true },
  '/body-shorter-than-interval': { status: 206, contentRange: `bytes 10-19/${TOTAL}`, body: [10, 15], chunked: true },
  '/range-ignored': { status: 200, body: [0, TOTAL] },
}

let server: Server
let base = ''
let requests = 0

// '/endless': a 206 with a CORRECT one-byte Content-Range for `bytes=-1`, chunked (no Content-Length),
// whose body never ends: a 12-byte first chunk (the review's case), then a 64-byte chunk every 5 ms
// until the client goes away or ENDLESS_CAP chunks are written. Records how far it got.
const ENDLESS_CAP = 2000
const endless = { chunks: 0, bytes: 0, closed: false }
const errorBody = { bytes: 0, closed: false }

before(async () => {
  server = createServer((req, res) => {
    requests++
    if (req.url === '/error-endless') {
      // An error status whose body never ends: only a bounded diagnostic may be read.
      Object.assign(errorBody, { bytes: 0, closed: false })
      res.writeHead(503, { 'Content-Type': 'text/plain' })
      const timer = setInterval(() => {
        if (errorBody.bytes >= 2_000_000) return void (clearInterval(timer), res.end())
        res.write(Buffer.alloc(4096, 'x'))
        errorBody.bytes += 4096
      }, 2)
      res.write('Service   Unavailable\n')
      res.on('close', () => {
        clearInterval(timer)
        errorBody.closed = true
      })
      return
    }
    if (req.url === '/endless') {
      Object.assign(endless, { chunks: 0, bytes: 0, closed: false })
      res.writeHead(206, { 'Content-Range': `bytes ${TOTAL - 1}-${TOTAL - 1}/${TOTAL}` })
      const send = (n: number): void => {
        res.write(Buffer.alloc(n, 7))
        endless.chunks++
        endless.bytes += n
      }
      send(12)
      const timer = setInterval(() => (endless.chunks < ENDLESS_CAP ? send(64) : (clearInterval(timer), res.end())), 5)
      res.on('close', () => {
        clearInterval(timer)
        endless.closed = true
      })
      return
    }
    const reply = REPLIES[req.url ?? '']
    if (!reply) {
      res.writeHead(404).end()
      return
    }
    const body = RESOURCE.subarray(reply.body[0], reply.body[1])
    const headers: Record<string, string> = {}
    if (reply.contentRange) headers['Content-Range'] = reply.contentRange
    if (!reply.chunked) headers['Content-Length'] = String(body.length)
    res.writeHead(reply.status, headers)
    res.end(Buffer.from(body))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('getBytes range validation', () => {
  it('rejects a 206 whose interval differs from a suffix request, without retrying', async () => {
    const before = requests
    await assert.rejects(getBytes(`${base}/suffix-wrong-interval`, { range: 'bytes=-1' }), /carries bytes 0-127, expected bytes 999-999/)
    assert.equal(requests - before, 1, 'a wrong interval is a protocol error, not a transient one')
  })

  it('accepts the exact suffix interval and reports the total', async () => {
    const r = await getBytes(`${base}/suffix-ok`, { range: 'bytes=-1' })
    assert.equal(r.status, 206)
    assert.equal(r.total, TOTAL)
    assert.deepEqual([...r.bytes], [RESOURCE[TOTAL - 1]])
  })

  it('accepts the exact closed interval', async () => {
    const r = await getBytes(`${base}/closed-ok`, { range: 'bytes=10-19' })
    assert.deepEqual([...r.bytes], [...RESOURCE.subarray(10, 20)])
  })

  it('rejects a shifted closed interval', async () => {
    await assert.rejects(getBytes(`${base}/closed-shifted`, { range: 'bytes=10-19' }), /expected bytes 10-19/)
  })

  it('accepts a closed request cut short only at the end of the resource', async () => {
    const r = await getBytes(`${base}/closed-truncated-at-end`, { range: 'bytes=990-1099' })
    assert.equal(r.bytes.length, 10)
  })

  it('rejects a closed request cut short before the end of the resource', async () => {
    await assert.rejects(getBytes(`${base}/closed-short-not-at-end`, { range: 'bytes=10-19' }), /expected bytes 10-19/)
  })

  it('rejects a 206 with no Content-Range', async () => {
    await assert.rejects(getBytes(`${base}/no-content-range`, { range: 'bytes=10-19' }), /no usable Content-Range/)
  })

  it('rejects a body longer than the interval it names', async () => {
    await assert.rejects(getBytes(`${base}/body-longer-than-interval`, { range: 'bytes=10-19' }), /sent more than 10 bytes/)
  })

  it('rejects a body that ends short of the interval', async () => {
    await assert.rejects(getBytes(`${base}/body-shorter-than-interval`, { range: 'bytes=10-19' }), /sent 5 of 10 bytes/)
  })

  it('cancels a correctly labelled but overlong chunked body at its first excess chunk', async () => {
    // The first read holds the 12-byte chunk (more if the socket coalesced writes under load); either
    // way it overruns the 1-byte interval and is the read that cancels.
    await assert.rejects(getBytes(`${base}/endless`, { range: 'bytes=-1' }), /sent more than 1 bytes; cancelled the body at \d+/)
    // the server sees the connection close long before it runs out of chunks to send
    for (let i = 0; i < 200 && !endless.closed; i++) await new Promise((r) => setTimeout(r, 10))
    assert.ok(endless.closed, 'client cancelled the stream')
    assert.ok(endless.chunks < 50, `server wrote ${endless.chunks} chunks (${endless.bytes} B) before the cancel, of ${ENDLESS_CAP}`)
  })

  it('reads only a bounded diagnostic from an error body, then cancels it', async () => {
    await assert.rejects(getBytes(`${base}/error-endless`, { range: 'bytes=0-9', attempts: 1 }), /status 503: Service Unavailable x+/)
    for (let i = 0; i < 200 && !errorBody.closed; i++) await new Promise((r) => setTimeout(r, 10))
    assert.ok(errorBody.closed, 'client cancelled the error body')
    assert.ok(errorBody.bytes < 200_000, `server wrote ${errorBody.bytes} B of a 2 MB error body before the cancel`)
  })

  it('returns empty bytes with status 200 when the server ignores Range', async () => {
    const r = await getBytes(`${base}/range-ignored`, { range: 'bytes=-1' })
    assert.equal(r.status, 200)
    assert.equal(r.bytes.length, 0)
  })

  it('rejects unsupported Range forms before any request', async () => {
    const before = requests
    for (const range of ['bytes=5-', 'bytes=0-1,5-6', 'bytes=9-3', 'bytes=-0', 'items=0-1']) {
      await assert.rejects(getBytes(`${base}/closed-ok`, { range }), /unsupported Range/)
    }
    assert.equal(requests - before, 0)
  })
})
