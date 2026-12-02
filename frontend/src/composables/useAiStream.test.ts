import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { registerApiHooks } from '@/api/client'
import { i18n } from '@/i18n'
import { useAiStream } from './useAiStream'

const onUnauthorized = vi.fn()

beforeEach(() => {
  onUnauthorized.mockReset()
  registerApiHooks({ onUnauthorized })
})
afterEach(() => {
  registerApiHooks({ onUnauthorized: undefined })
  vi.unstubAllGlobals()
})

function request(token: ReturnType<ReturnType<typeof useAiStream>['beginStream']>) {
  return {
    question: 'q',
    history: [],
    cancelToken: token,
    conversationId: null,
    liteContext: false,
  }
}

describe('useAiStream', () => {
  it('askStream 401 triggers onUnauthorized and does not surface a rejection error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401 })))
    const { beginStream, streamAnswer } = useAiStream()
    const token = beginStream()
    const onDelta = vi.fn()
    const outcome = await streamAnswer(request(token), onDelta)
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(outcome.completed).toBe(false)
    expect(onDelta).not.toHaveBeenCalled()
  })

  it('a non-401 HTTP rejection throws a translated message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 500 })))
    const { beginStream, streamAnswer } = useAiStream()
    const token = beginStream()
    await expect(streamAnswer(request(token), vi.fn())).rejects.toThrow(
      i18n.global.t('ai.streamRejected', { status: 500 }),
    )
    expect(i18n.global.t('ai.streamRejected', { status: 500 })).toContain('500')
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('aborting before response cancels fetch (signal passed through, no state update)', async () => {
    let signal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        const s = init.signal as AbortSignal
        signal = s
        return new Promise((_res, rej) => {
          s.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))
        })
      }),
    )
    const scope = effectScope()
    const { beginStream, streamAnswer } = scope.run(() => useAiStream())!
    const token = beginStream()
    const onDelta = vi.fn()
    const pending = streamAnswer(request(token), onDelta)
    expect(signal).toBeDefined()
    expect(signal!.aborted).toBe(false)
    scope.stop() // owner unmounted
    expect(signal!.aborted).toBe(true)
    await expect(pending).resolves.toMatchObject({ deltas: 0, completed: false })
    expect(token.v).toBe(true)
    expect(onDelta).not.toHaveBeenCalled()
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('starting a new stream aborts the previous one', async () => {
    const signals: AbortSignal[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        signals.push(init.signal as AbortSignal)
        return new Promise(() => {})
      }),
    )
    const { beginStream, streamAnswer } = useAiStream()
    void streamAnswer(request(beginStream()), vi.fn())
    void streamAnswer(request(beginStream()), vi.fn())
    expect(signals[0].aborted).toBe(true)
    expect(signals[1].aborted).toBe(false)
  })
})
