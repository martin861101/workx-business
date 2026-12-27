import puppeteer, { Browser } from 'puppeteer-core'

let browserInstance: Browser | null = null
let browserPromise: Promise<Browser> | null = null

async function getBrowser(): Promise<Browser> {
  if (browserInstance && browserInstance.connected) {
    return browserInstance
  }
  if (browserPromise) {
    return browserPromise
  }

  const executablePath =
    process.env.PUPPETEER_EXECUTABLE_PATH ||
    '/usr/bin/chromium'

  browserPromise = puppeteer
    .launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    })
    .then((b) => {
      browserInstance = b
      b.on('disconnected', () => {
        browserInstance = null
        browserPromise = null
      })
      browserPromise = null
      return b
    })
    .catch((err) => {
      browserPromise = null
      throw err
    })

  return browserPromise
}

export async function renderHtmlToPdf(html: string): Promise<Buffer> {
  const browser = await getBrowser()
  const page = await browser.newPage()
  try {
    await page.setJavaScriptEnabled(false)
    await page.setRequestInterception(true)
    page.on('request', request => {
      if (request.url().startsWith('data:')) void request.continue()
      else void request.abort()
    })
    await page.setContent(html, { waitUntil: 'load', timeout: 25000 })
    const pdfUint8 = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '0mm', right: '0mm', bottom: '0mm', left: '0mm' },
    })
    return Buffer.from(pdfUint8)
  } finally {
    await page.close().catch(() => {})
  }
}

export async function closePdfBrowser(): Promise<void> {
  if (browserInstance) {
    await browserInstance.close().catch(() => {})
    browserInstance = null
  }
}
