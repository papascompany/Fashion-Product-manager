/** 썸네일 단가·해상도 상한 — 서버 차감과 화면 표시가 함께 쓰는 규칙 */
import { describe, it, expect } from 'vitest'
import { capResolution, thumbnailCredits } from '@/lib/plan-settings-shared'
import { estimateShotCredits, type ShotJob } from '@/lib/detail-page/shot-plan'

describe('thumbnailCredits', () => {
  it.each([[1, 1, 2], [2, 2, 4], [3, 2, 4], [4, 3, 6]])('%i장: 2K %i, 4K %i 크레딧', (count, standard, high) => {
    expect(thumbnailCredits(count, '1K')).toBe(standard)
    expect(thumbnailCredits(count, '2K')).toBe(standard)
    expect(thumbnailCredits(count, '4K')).toBe(high)
  })

  it('상세페이지 컷 예상치와 일치한다', () => {
    expect(estimateShotCredits([{ engine: 'thumbnail' } as ShotJob])).toBe(thumbnailCredits(1, '2K'))
  })
})

describe('capResolution', () => {
  it('플랜 상한을 넘는 요청만 낮춘다', () => {
    expect(capResolution('4K', '2K')).toBe('2K')
    expect(capResolution('2K', '1K')).toBe('1K')
    expect(capResolution('2K', '4K')).toBe('2K')
    expect(capResolution('4K', '4K')).toBe('4K')
  })
})
