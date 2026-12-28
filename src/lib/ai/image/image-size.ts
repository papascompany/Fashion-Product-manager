/**
 * JPEG·PNG 헤더에서 실제 픽셀 크기를 읽는다. 읽을 수 없으면 null.
 * 모델이 요청 크기를 지켰는지 확인하고 DB 에 실제 값을 남기기 위한 용도.
 */
export function readImageSize(buf: Buffer): { width: number; height: number } | null {
  // PNG: 시그니처(8) + IHDR 길이·타입(8) 뒤에 width, height
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  }

  // JPEG: SOF 마커(C0~CF, 단 C4·C8·CC 제외)에 height, width
  if (buf.length < 4 || buf.readUInt16BE(0) !== 0xffd8) return null
  let offset = 2
  while (offset + 9 <= buf.length) {
    if (buf[offset] !== 0xff) return null
    const marker = buf[offset + 1]
    if (marker === 0xff) {
      offset += 1 // 채움 바이트
      continue
    }
    const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    if (isSof) {
      return { width: buf.readUInt16BE(offset + 7), height: buf.readUInt16BE(offset + 5) }
    }
    offset += 2 + buf.readUInt16BE(offset + 2)
  }
  return null
}
