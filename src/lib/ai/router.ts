/**
 * AI 멀티 프로바이더 라우터
 *
 * 환경변수로 작업별 모델을 선택합니다.
 *   MODEL_<TASK>=<provider>:<model-id>
 *   MODEL_<TASK>_FALLBACK=<provider>:<model-id>
 *
 * 예시:
 *   MODEL_ANALYZE=google:gemini-3.5-flash-lite
 *   MODEL_ANALYZE_FALLBACK=anthropic:claude-haiku-5-5
 *
 * provider 종류:
 *   - anthropic           Claude (ANTHROPIC_API_KEY 필요)
 *   - google              Gemini (GOOGLE_GENERATIVE_AI_API_KEY 필요)
 *   - local               OpenAI-호환 로컬 엔드포인트
 *                         (LOCAL_LLM_BASE_URL, LOCAL_LLM_API_KEY 필요)
 */

import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { wrapLanguageModel } from 'ai'
import type { JSONValue, LanguageModel, LanguageModelMiddleware } from 'ai'
import type { AITask, AIProvider, ModelSpec } from './types'

// ─── 기본값 (env 미설정 시 fallback) ────────────────────────────────────────
// 모델을 바꾸면 스튜디오 화면 하단의 "Text & Vision" 표기도 함께 고칠 것.
// 2026-12 비용 우선 조합. 이전 기본값(claude-sonnet-4-5 · gemini-2.5-flash/pro)은
// 각각 2026-11-30(Anthropic API) · 2026-12-01(Gemini API)에 지원 종료됐다.

const DEFAULTS: Record<AITask, ModelSpec> = {
  analyze:     'google:gemini-3.5-flash-lite',
  naming:      'anthropic:claude-haiku-5-5',
  tagline:     'anthropic:claude-haiku-5-5',
  description: 'anthropic:claude-haiku-5-5',
  detail_page: 'anthropic:claude-haiku-5-5',
}

const DEFAULT_FALLBACKS: Record<AITask, ModelSpec> = {
  analyze:     'anthropic:claude-haiku-5-5',
  naming:      'google:gemini-3.5-flash-lite',
  tagline:     'google:gemini-3.5-flash-lite',
  description: 'google:gemini-3.8-flash',
  detail_page: 'google:gemini-3.8-flash',
}

// ─── 모델별 호출 옵션 보정 (middleware) ────────────────────────────────────
// 생각(thinking) 모델은 생각 토큰도 출력 상한에 포함된다. 호출부의 작은
// maxOutputTokens(256~2048)로는 답이 잘리거나 비어 나올 수 있어 하한을 둔다.
// 상한은 과금 기준이 아니라 실제 생성량만 과금되므로 비용은 늘지 않는다.
const MIN_OUTPUT_TOKENS = 4096

// effort 를 받는 Claude 세대(4.6 이상 · 5.x). Sonnet/Haiku 4.5 는 effort 에 400.
const CLAUDE_EFFORT_MODEL = /^claude-(opus|sonnet|haiku|fable|mythos)-(5|4-[6-9])/

type ProviderOptionMap = Record<string, Record<string, JSONValue | undefined>>

function providerDefaults(
  provider: AIProvider,
  modelId: string
): ProviderOptionMap | null {
  if (provider === 'anthropic') {
    return {
      anthropic: {
        // 설치된 SDK 가 모르는 신형 모델은 'json' 도구 강제 호출로 떨어지는데,
        // 생각이 켜진 모델에서는 강제 도구 호출이 거부될 수 있다 → 공식 structured output 사용.
        structuredOutputMode: 'outputFormat',
        ...(CLAUDE_EFFORT_MODEL.test(modelId) && { effort: 'low' }),
      },
    }
  }
  if (provider === 'google' && /^gemini-([3-9]|\d{2})/.test(modelId)) {
    return { google: { thinkingConfig: { thinkingLevel: 'low' } } }
  }
  return null
}

export function tuningMiddleware(
  provider: AIProvider,
  modelId: string
): LanguageModelMiddleware {
  const defaults = providerDefaults(provider, modelId)
  return {
    specificationVersion: 'v3',
    transformParams: async ({ params }) => {
      const providerOptions: ProviderOptionMap = { ...(params.providerOptions ?? {}) }
      if (defaults) {
        for (const [key, value] of Object.entries(defaults)) {
          // 호출부가 직접 넣은 값이 우선
          providerOptions[key] = { ...value, ...(providerOptions[key] ?? {}) }
        }
      }
      return {
        ...params,
        maxOutputTokens: Math.max(params.maxOutputTokens ?? 0, MIN_OUTPUT_TOKENS),
        providerOptions,
      }
    },
  }
}

// ─── ModelSpec 파싱 ────────────────────────────────────────────────────────

function parseSpec(spec: ModelSpec): { provider: AIProvider; modelId: string } {
  const [provider, ...rest] = spec.split(':')
  const modelId = rest.join(':') // 콜론이 모델명에 포함될 수도 있음 (예: openrouter)
  if (!provider || !modelId) {
    throw new Error(
      `Invalid ModelSpec "${spec}". 형식: "provider:model-id" (예: "anthropic:claude-haiku-5-5")`
    )
  }
  if (provider !== 'anthropic' && provider !== 'google' && provider !== 'local') {
    throw new Error(
      `Unknown provider "${provider}". 지원: anthropic, google, local`
    )
  }
  return { provider: provider as AIProvider, modelId }
}

// ─── 프로바이더 팩토리 (lazy init, edge-safe) ──────────────────────────────

function getAnthropicProvider() {
  return createAnthropic({
    apiKey: process.env.ANTHROPIC_API_KEY,
  })
}

function getGoogleProvider() {
  return createGoogleGenerativeAI({
    apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
  })
}

function getLocalProvider() {
  const baseURL = process.env.LOCAL_LLM_BASE_URL
  if (!baseURL) {
    throw new Error(
      'LOCAL_LLM_BASE_URL이 설정되지 않았습니다. (예: http://localhost:11434/v1)'
    )
  }
  return createOpenAICompatible({
    name: 'local',
    baseURL,
    apiKey: process.env.LOCAL_LLM_API_KEY ?? 'not-needed',
  })
}

// ─── ModelSpec → LanguageModel 변환 ────────────────────────────────────────

function buildModel(spec: ModelSpec): LanguageModel {
  const { provider, modelId } = parseSpec(spec)
  switch (provider) {
    case 'anthropic':
      return wrapLanguageModel({
        model: getAnthropicProvider()(modelId),
        middleware: tuningMiddleware(provider, modelId),
      })
    case 'google':
      return wrapLanguageModel({
        model: getGoogleProvider()(modelId),
        middleware: tuningMiddleware(provider, modelId),
      })
    case 'local':
      return getLocalProvider()(modelId)
  }
}

// ─── 작업별 모델 + Fallback 체인 조회 ──────────────────────────────────────

export interface ResolvedModels {
  primary: LanguageModel
  fallback: LanguageModel | null
  primarySpec: ModelSpec
  fallbackSpec: ModelSpec | null
}

/**
 * 작업명으로 1순위·2순위 모델을 조회한다.
 * env 미설정 시 DEFAULTS 사용.
 */
export function resolveModels(task: AITask): ResolvedModels {
  const envKey = `MODEL_${task.toUpperCase()}`
  const envFallbackKey = `MODEL_${task.toUpperCase()}_FALLBACK`

  const primarySpec = process.env[envKey] || DEFAULTS[task]
  const fallbackSpec = process.env[envFallbackKey] || DEFAULT_FALLBACKS[task]

  const primary = buildModel(primarySpec)
  // 1순위와 2순위가 같으면 fallback 없음
  const fallback =
    fallbackSpec && fallbackSpec !== primarySpec ? buildModel(fallbackSpec) : null

  return {
    primary,
    fallback,
    primarySpec,
    fallbackSpec: fallback ? fallbackSpec : null,
  }
}

/**
 * 1순위 실패(rate limit / 잔액부족 / 일시 에러) 시 2순위로 자동 재시도하는 헬퍼.
 * 호출자가 model을 인자로 받는 작업(generateObject, streamText 등)을 함수로 감싸 전달한다.
 *
 * 예시:
 *   const result = await runWithFallback('naming', (model) =>
 *     generateObject({ model, schema, prompt })
 *   )
 */
export async function runWithFallback<T>(
  task: AITask,
  fn: (model: LanguageModel, spec: ModelSpec) => Promise<T>
): Promise<T> {
  const { primary, fallback, primarySpec, fallbackSpec } = resolveModels(task)
  try {
    return await fn(primary, primarySpec)
  } catch (err) {
    if (!fallback || !fallbackSpec) throw err
    if (!isRetriableError(err)) throw err
    console.warn(
      `[ai/router] task=${task} primary="${primarySpec}" failed → fallback="${fallbackSpec}"`,
      err instanceof Error ? err.message : err
    )
    return await fn(fallback, fallbackSpec)
  }
}

/** 어떤 에러가 fallback 트리거할지 — 잔액·rate-limit·일시적 네트워크 오류 + 스키마 파싱 실패 */
function isRetriableError(err: unknown): boolean {
  const message = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase()
  const status = (err as { status?: number; statusCode?: number })?.status
              ?? (err as { status?: number; statusCode?: number })?.statusCode

  if (status === 429 || status === 402 || status === 503 || status === 529) return true
  if (/rate.?limit|too many requests|overloaded|capacity/i.test(message)) return true
  if (/credit.?balance|insufficient.*credit|quota/i.test(message)) return true
  if (/timeout|aborted|econnreset|fetch.?failed/i.test(message)) return true
  // v1.1 — AI SDK 의 NoObjectGeneratedError (Gemini Flash 가 스키마 불일치 응답 반환 시) 도 fallback
  if (/no object generated|could not parse|invalid.?json|response.?validation/i.test(message)) return true
  return false
}
