import http from 'http'
import fetch from 'node-fetch'
import WebSocket from 'ws'
import logger from './Logger'
import { ADD_TASK_TYPE } from '@shared/constants'
import { parseAddUri } from '../utils/rpc'

// Clients expect a GID back; the real one only exists once the user confirms the dialog.
const PENDING_GID = '0000000000000000'

export default class RpcProxy {
  constructor (options = {}) {
    this.port = options.port
    this.secret = options.secret || ''
    this.realPort = Number(this.port) + 2
    this.server = null
  }

  /**
   * Shows the Add Task dialog for addUri requests instead of letting aria2 start them.
   * @returns {null|{status: number, body: object}} the reply to send, or null to forward to aria2.
   */
  intercept (text) {
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch (e) {
      return null
    }

    const requests = [].concat(parsed)
    const results = requests.map(request => parseAddUri(request, this.secret))
    // Take over only when every call is an addUri. A multicall or a mixed batch comes from
    // a client that needs aria2's real answers (e.g. GIDs it will poll), so it passes through.
    if (results.length === 0 || results.some(result => !result)) {
      return null
    }

    const replies = requests.map((request, index) => {
      const { error, task } = results[index]
      if (error) {
        return { id: request.id, jsonrpc: '2.0', error: { code: 1, message: error } }
      }

      logger.info('[RpcProxy] Intercepted aria2.addUri, opening Add Task for', task.uri)
      global.application.sendCommandToAll('application:new-task', {
        type: ADD_TASK_TYPE.URI,
        ...task
      })
      global.application.show()
      return { id: request.id, jsonrpc: '2.0', result: PENDING_GID }
    })

    return {
      status: results.some(result => result.error) ? 400 : 200,
      body: Array.isArray(parsed) ? replies : replies[0]
    }
  }

  start () {
    this.server = http.createServer((req, res) => {
      // CORS headers
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')

      if (req.method === 'OPTIONS') {
        res.writeHead(200)
        res.end()
        return
      }

      // Collect raw chunks: decoding each one alone corrupts a multi-byte
      // character (e.g. an Arabic file name) that straddles two chunks.
      const chunks = []
      req.on('error', (err) => logger.warn('[RpcProxy] req error:', err.message))
      res.on('error', (err) => logger.warn('[RpcProxy] res error:', err.message))
      req.on('data', chunk => chunks.push(chunk))
      req.on('end', async () => {
        const body = Buffer.concat(chunks).toString()
        try {
          const reply = body ? this.intercept(body) : null
          if (reply) {
            res.writeHead(reply.status, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify(reply.body))
            return
          }

          const proxyRes = await fetch(`http://127.0.0.1:${this.realPort}${req.url}`, {
            method: req.method,
            headers: { 'Content-Type': 'application/json' },
            body: body || undefined
          })
          const proxyText = await proxyRes.text()
          res.writeHead(proxyRes.status, { 'Content-Type': 'application/json' })
          res.end(proxyText)
        } catch (err) {
          logger.warn('[RpcProxy] error proxying:', err.message)
          res.writeHead(502, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: 1, message: 'Motrix engine is not reachable' } }))
        }
      })
    })

    const wss = new WebSocket.Server({ noServer: true })

    this.server.on('upgrade', (req, socket, head) => {
      const targetWs = new WebSocket(`ws://127.0.0.1:${this.realPort}${req.url}`)

      targetWs.on('error', (err) => {
        logger.warn('[RpcProxy] targetWs error:', err.message)
        if (socket.writable) {
          socket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n')
        }
        socket.destroy()
      })

      targetWs.on('open', () => {
        wss.handleUpgrade(req, socket, head, (clientWs) => {
          clientWs.on('error', (err) => {
            logger.warn('[RpcProxy] clientWs error:', err.message)
          })

          clientWs.on('message', (data) => {
            const reply = this.intercept(data.toString())
            if (reply) {
              clientWs.send(JSON.stringify(reply.body))
              return
            }
            if (targetWs.readyState === WebSocket.OPEN) {
              targetWs.send(data.toString())
            }
          })

          targetWs.on('message', (data) => {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(data.toString())
            }
          })

          clientWs.on('close', () => targetWs.close())
          targetWs.on('close', () => clientWs.close())
        })
      })
    })
    this.server.on('error', (err) => {
      logger.warn('[RpcProxy] server error:', err.message)
    })

    this.server.listen(this.port, '127.0.0.1', () => {
      logger.info(`[Motrix] RpcProxy listening on ${this.port}, proxying to ${this.realPort}`)
    })
  }

  stop () {
    if (this.server) {
      this.server.close()
      this.server = null
    }
  }
}
