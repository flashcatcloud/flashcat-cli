import http from 'http'
import {AddressInfo} from 'net'

import {getProxyAgent, getRequestBuilder} from '../utils'

// `proxy-agent` is loaded with a dynamic import, so these tests need Jest's
// `--experimental-vm-modules` flag (set in the `test` script).

const listen = async (handler: http.RequestListener) => {
  const server = http.createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

  return {server, port: (server.address() as AddressInfo).port}
}

const close = (server: http.Server) => new Promise((resolve) => server.close(resolve))

describe('getProxyAgent', () => {
  test('reuses the same agent for concurrent and later calls with the same proxy', async () => {
    const proxyOpts = {protocol: 'http' as const, host: 'concurrent-proxy.example', port: 3128}

    const agents = await Promise.all([1, 2, 3].map(() => getProxyAgent(proxyOpts)))
    const laterAgent = await getProxyAgent(proxyOpts)

    try {
      expect(new Set(agents).size).toBe(1)
      expect(laterAgent).toBe(agents[0])
    } finally {
      agents[0].destroy()
    }
  })
})

describe('getRequestBuilder', () => {
  test('sends requests through the configured proxy', async () => {
    const proxied: string[] = []
    const proxy = await listen((req, res) => {
      proxied.push(req.url ?? '')
      res.end('via proxy')
    })

    try {
      const request = getRequestBuilder({
        apiKey: 'key',
        baseUrl: 'http://intake.example',
        proxyOpts: {protocol: 'http', host: '127.0.0.1', port: proxy.port},
      })
      const response = await request({url: '/upload', method: 'GET'})

      expect(response.data).toBe('via proxy')
      expect(proxied).toEqual(['http://intake.example/upload'])
    } finally {
      await close(proxy.server)
    }
  })

  test('connects directly when no proxy is configured', async () => {
    const target = await listen((req, res) => res.end(`direct ${req.url}`))

    try {
      const request = getRequestBuilder({apiKey: 'key', baseUrl: `http://127.0.0.1:${target.port}`})
      const response = await request({url: '/upload', method: 'GET'})

      expect(response.data).toBe('direct /upload')
    } finally {
      await close(target.server)
    }
  })
})
