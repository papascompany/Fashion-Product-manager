/**
 * 이미지 해상도 전달·기록 회귀 테스트.
 * 해상도를 프롬프트 문장으로만 보내 유료 플랜도 1K 로 출력되던 문제를 막는다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readImageSize } from '@/lib/ai/image/image-size'

const generateContent = vi.fn()

vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      return { generateContent }
    }
  },
}))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        getPublicUrl: (name: string) => ({ data: { publicUrl: `https://test.local/${name}` } }),
      }),
    },
  }),
}))
vi.unmock('@/lib/ai/image/nano-banana2-provider')

/** APP0 세그먼트 뒤에 SOF0 이 오는 최소 JPEG 헤더 */
function jpeg(width: number, height: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00])
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0, 0, 0, 0, 0x03])
  sof.writeUInt16BE(height, 5)
  sof.writeUInt16BE(width, 7)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof])
}

function png(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf)
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

describe('readImageSize', () => {
  it('JPEG·PNG 의 실제 크기를 읽는다', () => {
    expect(readImageSize(jpeg(3060, 5440))).toEqual({ width: 3060, height: 5440 })
    expect(readImageSize(png(2048, 1024))).toEqual({ width: 2048, height: 1024 })
  })

  it('알 수 없거나 잘린 데이터는 null', () => {
    expect(readImageSize(Buffer.from('not an image'))).toBeNull()
    expect(readImageSize(Buffer.from([0xff, 0xd8]))).toBeNull()
  })
})

describe('NanaBanana2Provider 해상도', () => {
  beforeEach(() => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'test')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.local')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test')
    generateContent.mockReset()
  })

  it.each(['1K', '2K', '4K'] as const)('%s 를 imageConfig 로 전달하고 실제 크기를 기록한다', async (resolution) => {
    generateContent.mockResolvedValue({
      response: {
        candidates: [{
          content: { parts: [{ inlineData: { mimeType: 'image/jpeg', data: jpeg(1817, 2272).toString('base64') } }] },
        }],
      },
    })
    const { NanaBanana2Provider } = await import('@/lib/ai/image/nano-banana2-provider')
    const result = await new NanaBanana2Provider().generate({
      referenceImages: ['data:image/png;base64,iVBORw0KGgo='],
      prompt: 'test',
      aspectRatios: ['4:5'],
      count: 1,
      resolution,
    })

    expect(generateContent.mock.calls[0][0].generationConfig.imageConfig).toEqual({
      aspectRatio: '4:5',
      imageSize: resolution,
    })
    expect(result.images[0]).toMatchObject({ width: 1817, height: 2272, aspectRatio: '4:5' })
  })
})
