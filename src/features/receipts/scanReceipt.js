// On-device receipt reading. The file never leaves the browser.
// - PDF e-receipts (Lukoil, Shell apps…) already contain text: pdf.js reads it
//   directly, no OCR needed. A scanned PDF with no text is rendered and OCR'd.
// - Photos are cleaned up on a canvas and read by Tesseract.js, which is only
//   downloaded the first time someone scans (language data from jsDelivr).

const MAX_WIDTH = 1600

const loadImage = (file) =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That file could not be opened as an image'))
    }
    image.src = url
  })

/**
 * Scales the photo down, converts it to greyscale and stretches the contrast
 * between the 2nd and 98th percentile. Thermal receipts are low contrast, so
 * this step matters more than anything else for OCR accuracy.
 */
export async function prepareImage(file) {
  const image = file instanceof HTMLCanvasElement ? file : await loadImage(file)
  const sourceWidth = image.naturalWidth ?? image.width
  const sourceHeight = image.naturalHeight ?? image.height
  const scale = Math.min(1, MAX_WIDTH / sourceWidth)
  const width = Math.round(sourceWidth * scale)
  const height = Math.round(sourceHeight * scale)

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.drawImage(image, 0, 0, width, height)

  const pixels = context.getImageData(0, 0, width, height)
  const { data } = pixels
  const histogram = new Uint32Array(256)
  const grey = new Uint8ClampedArray(width * height)

  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const value = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])
    grey[p] = value
    histogram[value] += 1
  }

  const percentile = (fraction) => {
    const target = grey.length * fraction
    let count = 0
    for (let value = 0; value < 256; value += 1) {
      count += histogram[value]
      if (count >= target) return value
    }
    return 255
  }

  const low = percentile(0.02)
  const high = Math.max(low + 1, percentile(0.98))
  const range = high - low

  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const value = ((grey[p] - low) / range) * 255
    data[i] = value
    data[i + 1] = value
    data[i + 2] = value
  }

  context.putImageData(pixels, 0, 0)
  return canvas
}

const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name)

async function loadPdf(file) {
  const [pdfjs, { default: workerUrl }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  return pdfjs.getDocument({ data: await file.arrayBuffer() }).promise
}

/** Rebuilds the lines of a PDF page from its positioned text pieces. */
export function linesFromTextItems(items) {
  const rows = []
  for (const item of items) {
    if (!item.str || !item.str.trim()) continue
    const x = item.transform[4]
    const y = item.transform[5]
    const height = Math.abs(item.transform[3]) || 10
    let row = rows.find((candidate) => Math.abs(candidate.y - y) < height * 0.5)
    if (!row) {
      row = { y, parts: [] }
      rows.push(row)
    }
    row.parts.push({ x, text: item.str })
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) => row.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(' '))
    .join('\n')
}

async function readPdf(file, onProgress) {
  const pdf = await loadPdf(file)
  const pageCount = Math.min(pdf.numPages, 3)
  const texts = []
  for (let number = 1; number <= pageCount; number += 1) {
    const page = await pdf.getPage(number)
    const content = await page.getTextContent()
    texts.push(linesFromTextItems(content.items))
  }
  const text = texts.join('\n')
  if (/\d[.,]\d/.test(text)) {
    onProgress?.(1)
    return text
  }

  // No text layer (a scan saved as PDF): render the first page and OCR it.
  const page = await pdf.getPage(1)
  const viewport = page.getViewport({ scale: 2 })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise
  return ocr(canvas, onProgress)
}

async function ocr(source, onProgress) {
  const [{ createWorker }, canvas] = await Promise.all([
    import('tesseract.js'),
    prepareImage(source),
  ])

  const worker = await createWorker(['bul', 'eng'], 1, {
    logger: (message) => {
      if (message.status === 'recognizing text') onProgress?.(message.progress)
    },
  })

  try {
    const { data } = await worker.recognize(canvas)
    return data.text
  } finally {
    await worker.terminate()
  }
}

/** Reads a receipt photo or PDF and returns its text. onProgress receives 0–1. */
export async function recognizeReceipt(file, onProgress) {
  return isPdf(file) ? readPdf(file, onProgress) : ocr(file, onProgress)
}
