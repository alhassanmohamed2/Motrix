// Run: node --test test/rpc.test.mjs
import test from 'node:test'
import assert from 'node:assert'
import { parseAddUri } from '../src/main/utils/rpc.js'

const addUri = (...params) => ({ jsonrpc: '2.0', id: 1, method: 'aria2.addUri', params })

test('maps out, dir and the headers the Add Task form has fields for', () => {
  const { task } = parseAddUri(addUri(['https://a.test/f.zip', 'https://mirror.test/f.zip'], {
    out: 'ملف.zip',
    dir: '/downloads/Archives',
    header: ['Referer: https://a.test/page', 'user-agent: UA/1.0', 'Cookie: sid=1; t=a:b', 'Authorization: Bearer x', 'Origin: https://a.test']
  }))
  assert.deepStrictEqual(task, {
    uri: 'https://a.test/f.zip',
    out: 'ملف.zip',
    dir: '/downloads/Archives',
    referer: 'https://a.test/page',
    userAgent: 'UA/1.0',
    cookie: 'sid=1; t=a:b',
    authorization: 'Bearer x'
  })
})

test('accepts a single header string and no options at all', () => {
  assert.deepStrictEqual(parseAddUri(addUri(['https://a.test/f'], { header: 'Referer: https://r.test/' })).task,
    { uri: 'https://a.test/f', referer: 'https://r.test/' })
  assert.deepStrictEqual(parseAddUri(addUri(['https://a.test/f'])).task, { uri: 'https://a.test/f' })
})

test('enforces the RPC secret like aria2 does', () => {
  const uris = ['https://a.test/f']
  assert.deepStrictEqual(parseAddUri(addUri(uris), 's3cret'), { error: 'Unauthorized' })
  assert.deepStrictEqual(parseAddUri(addUri('token:wrong', uris), 's3cret'), { error: 'Unauthorized' })
  assert.strictEqual(parseAddUri(addUri('token:s3cret', uris, { out: 'f' }), 's3cret').task.out, 'f')
  // no secret configured: a token is stripped and ignored
  assert.strictEqual(parseAddUri(addUri('token:anything', uris)).task.uri, uris[0])
})

test('leaves everything that is not a usable addUri to aria2', () => {
  assert.strictEqual(parseAddUri({ method: 'aria2.getVersion', params: [] }), null)
  assert.strictEqual(parseAddUri({ method: 'system.multicall', params: [[{ methodName: 'aria2.addUri', params: [['https://a.test/f']] }]] }), null)
  assert.strictEqual(parseAddUri(addUri([])), null)
  assert.strictEqual(parseAddUri({ method: 'aria2.addUri' }), null)
  assert.strictEqual(parseAddUri(null), null)
})
