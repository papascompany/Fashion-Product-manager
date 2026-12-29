/**
 * 이미지 분석 프롬프트 (기능 1개 = 파일 1개 원칙)
 * 비전 모델(lib/ai/router.ts 의 analyze)로 제품 이미지를 분석합니다.
 * v1.1: intent-injector 경유 (분석 단계에서도 사용자 의도가 있으면 타깃/카테고리 힌트로 반영)
 */

import { appendIntentSection } from './intent-injector'
import type { UserIntent } from '@/lib/ai/types'

export const ANALYZE_SYSTEM_PROMPT = `당신은 한국 이커머스 전문 상품 분석가입니다.
제품 이미지를 분석하여 상품명 생성과 마케팅 카피 작성에 필요한 구조화된 정보를 추출합니다.

반드시 JSON 형식으로만 응답하세요. 다른 텍스트는 절대 포함하지 마세요.`

export const ANALYZE_USER_PROMPT = `다음 제품 이미지를 분석하여 아래 JSON 형식으로 응답해주세요:

{
  "category": "제품 카테고리 (예: 텀블러, 티셔츠, 스마트폰 케이스)",
  "subcategory": "세부 카테고리",
  "colors": ["주요 색상1", "주요 색상2"],
  "materials": ["소재1", "소재2"],
  "style": "스타일 설명 (미니멀, 캐주얼, 프리미엄 등)",
  "targetAudience": "주요 타깃 고객층",
  "keyFeatures": ["핵심 특징1", "핵심 특징2", "핵심 특징3"],
  "keywords": ["SEO 키워드1", "SEO 키워드2", "SEO 키워드3", "SEO 키워드4", "SEO 키워드5"],
  "mood": "제품 무드 (감성적, 실용적, 프리미엄 등)",
  "platform": "최적 판매 플랫폼 (쿠팡/네이버/무신사 중 1개)"
}`

/**
 * 사용자 의도를 반영해 분석 프롬프트를 빌드.
 * userIntent 가 없으면 ANALYZE_USER_PROMPT 와 동일.
 */
export const buildAnalyzePrompt = (params: {
  userIntent?: UserIntent
  refinement?: string
} = {}) =>
  appendIntentSection(ANALYZE_USER_PROMPT, params.userIntent, params.refinement)
