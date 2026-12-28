/**
 * NanaBanana2Provider
 * Google Nano Banana 3 (`gemini-nano-banana-3`)
 *
 * 특징:
 *  - referenceImage 인라인 전달 → Subject Consistency 유지
 *  - candidate_count: 최대 4 (병렬 비율 생성)
 *  - thinking_level: minimal(기본) / high(Pro+)
 *  - 결과 이미지 → Supabase Storage 업로드 후 서명 URL 반환
 *  - SynthID 워터마크 자동 삽입 (Google 정책)
 *
 * v1.1 perf patch:
 *  - URL→base64 변환을 generate() 에서 한 번만 수행 (3비율 3중 fetch 제거)
 *  - 이미지 fetch에 20s 타임아웃 적용
 *  - 개별 Gemini 호출에 해상도별 타임아웃 적용 (GEMINI_TIMEOUT_MS)
 *
 * 해상도·비율은 프롬프트 문장이 아니라 generationConfig.imageConfig 로 전달한다.
 * 문장으로만 지시하면 모델이 무시하고 기본값 1K 로 출력한다.
 */

import { GoogleGenerativeAI } from '@google/generative-ai'
import { createClient as createSupabaseAdminClient } from '@supabase/supabase-js'
import { readImageSize } from './image-size'
import type { IImageGenProvider, ImageGenParams, ImageGenResult, AspectRatio, Resolution } from './types'

// ─── Gemini 호출 타임아웃 ────────────────────────────────────────────────────
// 실측(2026-12-28): 2K 는 대개 13~28초지만 49초도 관측, 4K 26~32초. 4K 는 응답 본문도 약 10MB 라 여유를 더 둔다.
// 라우트 maxDuration(썸네일 180s, AI Fitting 150s·최대 2K) 안에 들어와야 한다.

const GEMINI_TIMEOUT_MS: Record<Resolution, number> = {
  '1K': 65_000,
  '2K': 90_000,
  '4K': 110_000,
}

// ─── URL → data URL 변환 헬퍼 ────────────────────────────────────────────────
// Gemini 에 전달하기 전에 한 번만 실행 — generate() 에서 사전 해상(resolve)

async function resolveImageToDataUrl(ref: string, timeoutMs = 20_000): Promise<string> {
  if (ref.startsWith('data:')) return ref  // 이미 data URL
  if (!ref.startsWith('http')) return ref  // 알 수 없는 형식 — 그대로 전달

  // URL → fetch → base64 data URL
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const resp = await fetch(ref, { signal: controller.signal })
    if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching image: ${ref}`)
    const buf = await resp.arrayBuffer()
    const base64 = Buffer.from(buf).toString('base64')
    const mimeType = resp.headers.get('content-type')?.split(';')[0]?.trim() ?? 'image/jpeg'
    return `data:${mimeType};base64,${base64}`
  } finally {
    clearTimeout(timer)
  }
}

// ─── Provider ───────────────────────────────────────────────────────────────

export class NanaBanana2Provider implements IImageGenProvider {
  private genAI: GoogleGenerativeAI
  private supabase: ReturnType<typeof createSupabaseAdminClient>

  constructor() {
    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY
    if (!apiKey) throw new Error('GOOGLE_GENERATIVE_AI_API_KEY is not set')

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !serviceKey) {
      throw new Error('Supabase environment variables are not set')
    }

    this.genAI = new GoogleGenerativeAI(apiKey)
    this.supabase = createSupabaseAdminClient(supabaseUrl, serviceKey)
  }

  async generate(params: ImageGenParams): Promise<ImageGenResult> {
    const {
      referenceImages,
      prompt,
      aspectRatios,
      count,
      resolution,
      thinking = 'minimal',
      seed,
    } = params

    // Nano Banana 3 (Google 2026-12-08 출시). 이전 gemini-3.1-flash-image-preview 는
    // 2026-06-25 종료 대상으로 공지돼 교체했다. 클래스명은 이력상 NanaBanana2 를 유지한다.
    const model = this.genAI.getGenerativeModel({
      model: 'gemini-nano-banana-3',
    })

    // ── 참조 이미지 사전 해상 ── URL → data URL 변환을 한 번만 실행 ─────────
    // 비율별 generateSingle 에서 각자 fetch 하던 비효율 제거:
    // 3비율 × 2이미지 = 6회 fetch → 1회 사전 fetch 후 공유.
    const resolvedRefs = await Promise.all(
      referenceImages.slice(0, 5).map((ref) =>
        resolveImageToDataUrl(ref).catch((err) => {
          console.warn('[NanaBanana2] ref image resolve failed:', err)
          return ref  // 실패 시 원본 전달 (generateSingle 에서 재시도)
        })
      )
    )

    // 종횡비당 count만큼 생성 (병렬)
    const tasks = aspectRatios.flatMap((ratio) =>
      Array.from({ length: count }, () => ({ ratio }))
    )

    const results = await Promise.allSettled(
      tasks.map(({ ratio }) =>
        this.generateSingle({ model, prompt, referenceImages: resolvedRefs, ratio, resolution, thinking, seed })
      )
    )

    const images: ImageGenResult['images'] = []

    for (const result of results) {
      if (result.status === 'fulfilled' && result.value) {
        images.push(result.value)
      }
    }

    if (images.length === 0) {
      // 전부 실패 — 사용자 메시지는 그대로 두되, **원인을 cause 로 보존**한다.
      // 예전에는 generateSingle 이 예외를 삼키고 null 을 반환해 상위 라우트의
      // 결제/쿼터 분류(BILLING_REQUIRED)가 절대 발화하지 못했다.
      // cause 는 서버 로그·분류용이며 클라이언트로 그대로 내보내지 않는다.
      const firstRejection = results.find(
        (r): r is PromiseRejectedResult => r.status === 'rejected'
      )
      throw new Error(
        '이미지 생성에 실패했습니다. 모든 요청이 거부되었습니다.',
        firstRejection ? { cause: firstRejection.reason } : undefined
      )
    }

    return {
      images,
      requestId: `nb2-${Date.now()}`,
      costTokens: images.length * 500, // 추정값
    }
  }

  private async generateSingle(params: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    model: any
    prompt: string
    referenceImages: string[]
    ratio: AspectRatio
    resolution: Resolution
    thinking: string
    seed?: number
  }): Promise<ImageGenResult['images'][number] | null> {
    const { model, prompt, referenceImages, ratio, resolution, seed } = params

    try {
      // 참조 이미지 파트 구성 (이미 data URL 로 변환된 상태)
      // Phase 4: multi-reference 지원
      // - 단일 이미지 (썸네일): [제품] 만 전달
      // - 멀티 이미지 (AI Fitting): [제품, 모델] 순서로 전달
      const parts: object[] = []

      for (const ref of referenceImages) {
        if (ref.startsWith('data:')) {
          const [header, data] = ref.split(',')
          const mimeType = header.split(':')[1]?.split(';')[0] ?? 'image/jpeg'
          parts.push({ inlineData: { mimeType, data } })
        } else if (ref.startsWith('http')) {
          // 사전 해상 실패 시 fallback — 15s 타임아웃 적용
          const ctrl = new AbortController()
          const t = setTimeout(() => ctrl.abort(), 15_000)
          try {
            const resp = await fetch(ref, { signal: ctrl.signal })
            const buf = await resp.arrayBuffer()
            const base64 = Buffer.from(buf).toString('base64')
            const mimeType = resp.headers.get('content-type') ?? 'image/jpeg'
            parts.push({ inlineData: { mimeType, data: base64 } })
          } finally {
            clearTimeout(t)
          }
        }
      }

      // 프롬프트 파트
      parts.push({
        text: `${prompt}\n\nCompose for ${ratio} aspect ratio. Preserve the exact product from the reference image — same shape, color, texture, and details.`,
      })

      // ── Gemini 호출 ─────────────────────────────────────────────────────
      const timeoutMs = GEMINI_TIMEOUT_MS[resolution]
      const geminiCall = model.generateContent({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseModalities: ['IMAGE', 'TEXT'],
          imageConfig: { aspectRatio: ratio, imageSize: resolution },
          // 컷 간 상품 일관성 lock seed (전달 시에만) — 모델이 무시해도 무해
          ...(typeof seed === 'number' ? { seed } : {}),
        },
      })
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Gemini timeout after ${timeoutMs / 1000}s (${ratio})`)), timeoutMs)
      )
      const response = await Promise.race([geminiCall, timeoutPromise])

      const candidate = response.response.candidates?.[0]
      if (!candidate) return null

      // 이미지 파트 추출
      for (const part of candidate.content.parts ?? []) {
        if (part.inlineData?.mimeType?.startsWith('image/')) {
          const buffer = Buffer.from(part.inlineData.data, 'base64')
          const size = readImageSize(buffer)
          if (!size) console.warn(`[NanaBanana2] 이미지 크기를 읽지 못했습니다 (${part.inlineData.mimeType})`)
          const imageUrl = await this.uploadToStorage(buffer, part.inlineData.mimeType, ratio)
          // 요청값이 아니라 파일의 실제 크기를 기록한다. 0 = 알 수 없음.
          return { url: imageUrl, width: size?.width ?? 0, height: size?.height ?? 0, aspectRatio: ratio }
        }
      }

      return null
    } catch (err) {
      console.error(`[NanaBanana2] generateSingle(${ratio}) failed:`, err)
      // 예외는 상위(generate)의 allSettled 로 전파한다 — 원인 보존용.
      // 일부 비율만 실패한 경우 generate() 가 성공분만 모으므로 동작은 이전과 동일하고,
      // 전부 실패했을 때만 첫 rejection 이 cause 로 쓰인다.
      throw err
    }
  }

  private async uploadToStorage(
    buffer: Buffer,
    mimeType: string,
    ratio: AspectRatio
  ): Promise<string> {
    const ext = mimeType.split('/')[1] ?? 'png'
    const fileName = `thumbnails/${Date.now()}-${ratio.replace(':', 'x')}.${ext}`

    const { error } = await this.supabase.storage
      .from('product-images')
      .upload(fileName, buffer, {
        contentType: mimeType,
        upsert: false,
      })

    if (error) throw new Error(`Storage upload failed: ${error.message}`)

    const { data } = this.supabase.storage
      .from('product-images')
      .getPublicUrl(fileName)

    return data.publicUrl
  }
}
