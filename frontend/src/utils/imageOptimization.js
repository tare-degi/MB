const MAX_DISPLAY_DIMENSION = 1024
const WEBP_QUALITY = 0.82
const JPEG_QUALITY = 0.84
const MIN_OPTIMIZE_BYTES = 120 * 1024

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('The selected image could not be read.'))
    image.src = url
  })
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('The image could not be prepared for upload.'))
    }, type, quality)
  })
}

export async function optimizeProfilePhoto(file) {
  if (!(typeof File !== 'undefined' && file instanceof File)) return file
  if (!/^image\/(jpe?g|png|webp)$/i.test(file.type)) return file

  const objectUrl = URL.createObjectURL(file)
  try {
    const image = await loadImage(objectUrl)
    const width = image.naturalWidth || image.width
    const height = image.naturalHeight || image.height
    if (!width || !height) return file

    const scale = Math.min(1, MAX_DISPLAY_DIMENSION / Math.max(width, height))
    const targetWidth = Math.max(1, Math.round(width * scale))
    const targetHeight = Math.max(1, Math.round(height * scale))
    const shouldResize = targetWidth !== width || targetHeight !== height
    if (!shouldResize && file.size <= MIN_OPTIMIZE_BYTES) return file

    const canvas = document.createElement('canvas')
    canvas.width = targetWidth
    canvas.height = targetHeight
    const context = canvas.getContext('2d', { alpha: true })
    if (!context) return file
    context.drawImage(image, 0, 0, targetWidth, targetHeight)

    const outputType = /image\/png/i.test(file.type) ? 'image/png' : 'image/webp'
    let blob
    try {
      blob = await canvasToBlob(canvas, outputType, outputType === 'image/webp' ? WEBP_QUALITY : undefined)
    } catch {
      if (outputType === 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY)
      else throw new Error('The image could not be prepared for upload.')
    }

    if (!blob || (blob.size >= file.size && !shouldResize)) return file
    const extension = blob.type === 'image/png' ? '.png' : blob.type === 'image/jpeg' ? '.jpg' : '.webp'
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'profile-photo'
    return new File([blob], `${baseName}${extension}`, { type: blob.type || outputType, lastModified: Date.now() })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export default optimizeProfilePhoto