/**
 * AI 라우터 — 비용 우선 기본 조합 + 모델별 호출 옵션 보정(middleware)
 *
 * tests/setup.ts 가 '@/lib/ai/router' 를 전역 mock 하므로 실제 모듈을 불러온다.
 */

import { describe, it, expect, vi } from 'vitest'
import type { LanguageModelMiddleware } from 'ai'

type Router = typeof import('@/lib/ai/router')
type TransformArgs = Parameters<NonNullable<LanguageModelMiddleware['transformParams']>>[0]
type CallParams = TransformArgs['params']

async function loadRouter(): Promise<Router> {
  return vi.importActual<Router>('@/lib/ai/router')
}

async function transform(
  router: Router,
  provider: 'anthropic' | 'google' | 'local',
  modelId: string,
  params: Partial<CallParams>
): Promise<CallParams> {
  const mw = router.tuningMiddleware(provider, modelId)
  if (!mw.transformParams) throw new Error('transformParams 없음')
  return mw.transformParams({
    type: 'generate',
    params: { prompt: [], ...params } as CallParams,
    model: {} as TransformArgs['model'],
  })
}

describe('router: 비용 우선 기본 조합', () => {
  it('env 가 없으면 작업별 1·2순위가 비용 우선 조합이다', async () => {
    const keys = ['ANALYZE', 'NAMING', 'TAGLINE', 'DESCRIPTION', 'DETAIL_PAGE']
    for (const k of keys) {
      vi.stubEnv(`MODEL_${k}`, '')
      vi.stubEnv(`MODEL_${k}_FALLBACK`, '')
    }
    const router = await loadRouter()

    expect(router.resolveModels('analyze').primarySpec).toBe('google:gemini-3.5-flash-lite')
    expect(router.resolveModels('analyze').fallbackSpec).toBe('anthropic:claude-haiku-5-5')
    expect(router.resolveModels('naming').primarySpec).toBe('anthropic:claude-haiku-5-5')
    expect(router.resolveModels('naming').fallbackSpec).toBe('google:gemini-3.5-flash-lite')
    expect(router.resolveModels('tagline').primarySpec).toBe('anthropic:claude-haiku-5-5')
    expect(router.resolveModels('description').fallbackSpec).toBe('google:gemini-3.8-flash')
    expect(router.resolveModels('detail_page').primarySpec).toBe('anthropic:claude-haiku-5-5')
    vi.unstubAllEnvs()
  })
})

describe('router: tuningMiddleware', () => {
  it('Claude 5.x: 공식 structured output + effort low + 출력 하한 4096', async () => {
    const router = await loadRouter()
    const out = await transform(router, 'anthropic', 'claude-haiku-5-5', { maxOutputTokens: 256 })
    expect(out.maxOutputTokens).toBe(4096)
    expect(out.providerOptions?.anthropic).toEqual({
      structuredOutputMode: 'outputFormat',
      effort: 'low',
    })
  })

  it('호출부가 준 더 큰 상한과 provider 옵션은 유지된다', async () => {
    const router = await loadRouter()
    const out = await transform(router, 'anthropic', 'claude-haiku-5-5', {
      maxOutputTokens: 8000,
      providerOptions: { anthropic: { effort: 'high' } },
    })
    expect(out.maxOutputTokens).toBe(8000)
    expect(out.providerOptions?.anthropic).toEqual({
      structuredOutputMode: 'outputFormat',
      effort: 'high',
    })
  })

  it('effort 를 거부하는 구형 Claude(4.5)에는 effort 를 넣지 않는다', async () => {
    const router = await loadRouter()
    const out = await transform(router, 'anthropic', 'claude-sonnet-4-5', {})
    expect(out.providerOptions?.anthropic).toEqual({ structuredOutputMode: 'outputFormat' })
  })

  it('Gemini 3.x 이상은 thinkingLevel low, 2.5 는 thinking 옵션 없음', async () => {
    const router = await loadRouter()
    const g3 = await transform(router, 'google', 'gemini-3.5-flash-lite', {})
    expect(g3.providerOptions?.google).toEqual({ thinkingConfig: { thinkingLevel: 'low' } })

    const g25 = await transform(router, 'google', 'gemini-2.5-flash-lite', {})
    expect(g25.providerOptions?.google).toBeUndefined()
    expect(g25.maxOutputTokens).toBe(4096)
  })
})
