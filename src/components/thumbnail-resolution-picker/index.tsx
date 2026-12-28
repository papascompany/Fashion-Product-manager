'use client'

/**
 * 썸네일 해상도 선택 — 기본(최대 2K) / 4K.
 * 표시 크레딧은 서버와 같은 thumbnailCredits() 로 계산한다. 실제 적용은 서버가 결정한다.
 */

import { Lock } from 'lucide-react'
import {
  DEFAULT_THUMBNAIL_RESOLUTION,
  capResolution,
  thumbnailCredits,
  type Resolution,
} from '@/lib/plan-settings-shared'

interface ThumbnailResolutionPickerProps {
  value: Resolution
  onChange: (resolution: Resolution) => void
  /** 플랜에서 허용하는 최대 해상도 */
  maxResolution: Resolution
  /** 이번 요청에서 만들 장수 */
  imageCount: number
}

export function ThumbnailResolutionPicker({
  value,
  onChange,
  maxResolution,
  imageCount,
}: ThumbnailResolutionPickerProps) {
  const standard = capResolution(DEFAULT_THUMBNAIL_RESOLUTION, maxResolution)
  const selected = capResolution(value, maxResolution)
  const options: Array<{ resolution: Resolution; use: string }> = [
    { resolution: standard, use: '쇼핑몰·SNS용' },
    { resolution: '4K', use: '대형 배너·인쇄용' },
  ]

  return (
    <fieldset>
      <legend className="text-[12px] font-semibold text-[#111111] mb-2">
        썸네일 해상도 <span className="font-normal text-[#707072]">· {imageCount}장 기준</span>
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {options.map(({ resolution, use }) => {
          const locked = capResolution(resolution, maxResolution) !== resolution
          const active = selected === resolution
          return (
            <label
              key={resolution}
              className={`p-3 bg-white has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#111111] ${locked ? 'cursor-not-allowed' : 'cursor-pointer'}`}
              style={{ boxShadow: active ? 'inset 0 0 0 2px #111111' : 'inset 0 0 0 1px #cacacb' }}
            >
              <input
                type="radio"
                name="thumbnail-resolution"
                value={resolution}
                checked={active}
                disabled={locked}
                onChange={() => onChange(resolution)}
                className="sr-only"
              />
              <span className="flex items-center justify-between gap-2 text-[13px] font-bold text-[#111111]">
                {resolution}
                <span className="text-[12px] font-semibold">
                  {locked ? (
                    <span className="inline-flex items-center gap-1 text-[#707072]">
                      <Lock className="w-3 h-3" aria-hidden /> Pro 이상
                    </span>
                  ) : (
                    `${thumbnailCredits(imageCount, resolution)}크레딧`
                  )}
                </span>
              </span>
              <span className="block mt-0.5 text-[11px] text-[#707072]">{use}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
