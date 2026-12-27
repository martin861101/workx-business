export const MAX_COLAB_FILE_BYTES = 25 * 1024 * 1024
export const MAX_SCREENSHOT_BYTES = 12 * 1024 * 1024

/**
 * Buffers a browser File into an in-memory File before clearing an <input type="file">.
 * On Android Chrome, clearing input.value synchronously (or streaming a content:// URI
 * lazily after async Axios interceptors / cookieStore reads) can invalidate the file
 * handle and trigger ERR_UPLOAD_FILE_CHANGED ("Network Error") before any HTTP request
 * leaves the browser.
 */
export async function snapshotUploadFile(file: File, maxBytes: number): Promise<File> {
  const name = file.name || 'file'
  if (file.size === 0) {
    throw new Error(`"${name}" is empty.`)
  }
  if (file.size > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024))
    throw new Error(`"${name}" exceeds the ${limitMb} MB limit.`)
  }
  try {
    const buf = await file.arrayBuffer()
    return new File([buf], name, {
      type: file.type || 'application/octet-stream',
      lastModified: file.lastModified,
    })
  } catch {
    throw new Error(
      `Could not read "${name}" from your device. Download or save the file locally and try again.`
    )
  }
}

export function isSupportedImageFile(file: File): boolean {
  if (/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) return true
  return /\.(png|jpe?g|webp|gif)$/i.test(file.name || '')
}
