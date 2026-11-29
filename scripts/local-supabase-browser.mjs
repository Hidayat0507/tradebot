import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

/** Browser regressions against the isolated app with a fresh password login. */
export async function testBrowser({ chromium, base, email, password, botId, regression, fillWebhook }) {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await context.route('**/*', route => {
      const host = new URL(route.request().url()).hostname
      return host === '127.0.0.1' || host === 'localhost' ? route.continue() : route.abort()
    })
    const page = await context.newPage()
    const screenshot = name => process.env.TRADEBOT_E2E_SHOTS
      ? page.screenshot({ path: resolve(process.env.TRADEBOT_E2E_SHOTS, name) }) : undefined
    page.setDefaultTimeout(8_000)
    const visit = path => page.goto(`${base}${path}`, { timeout: 120_000, waitUntil: 'networkidle' })
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    let loginStage = 'opening the auth page'
    try {
      await visit('/auth')
      const form = page.locator('form')
      loginStage = 'entering the email and password'
      await form.locator('input[name="email"]').fill(email)
      await form.locator('input[name="password"]').fill(password)
      loginStage = 'submitting the sign-in form'
      await form.getByRole('button', { name: 'Sign In', exact: true }).click()
      loginStage = 'waiting for the signed-in dashboard'
      await page.waitForURL(url => url.pathname === '/dashboard', { timeout: 30_000 })
    } catch {
      throw new Error(`Browser sign-in failed while ${loginStage}`)
    }

    await regression('B5 loaded bot detail fits a 390px viewport', async () => {
      await visit(`/bots/${botId}`)
      await page.getByRole('heading', { name: 'Webhook Configuration' }).waitFor({ timeout: 25_000 })
      return noOverflow()
    })
    await visit('/bots/create')
    await regression('B5 create form fits a 390px viewport', noOverflow)
    await regression('B13 create page has an h1 and labelled exchange and pair controls', async () =>
      await page.getByRole('heading', { level: 1, name: 'Create Bot' }).count() === 1
      && await page.getByRole('combobox', { name: 'Exchange' }).count() === 1
      && await page.getByRole('combobox', { name: 'Trading Pair' }).count() === 1)
    await regression('B14 create page has desktop gutters and a paper alert example', async () => {
      await page.setViewportSize({ width: 1280, height: 844 })
      const heading = await page.getByRole('heading', { name: 'Create Bot' }).boundingBox()
      const paper = page.getByTestId('paper-alert-example')
      const example = await paper.count() ? JSON.parse(await paper.textContent()) : {}
      await page.setViewportSize({ width: 390, height: 844 })
      return heading?.x > 0 && 'amount' in example && 'price' in example
    })

    await regression('B10 create form defaults to Paper', async () =>
      await page.getByLabel('Trading Mode').inputValue() === 'paper')

    await regression('B10 Testnet form rejects missing sandbox credentials', async () => {
      await page.getByLabel('Trading Mode').selectOption('testnet')
      if (await page.getByLabel('Trading Pair').inputValue() !== 'BTC/USDT:USDT') {
        console.error('B10 browser testnet pair was not selected')
        return false
      }
      await page.getByLabel('Bot Name').fill('Browser Testnet')
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.getByLabel('Stop-loss (%)').fill('5')
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.getByLabel('API Key', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Create Bot' }).click()
      await page.getByText('API Key is required', { exact: true }).waitFor()
      return await page.getByText('API Secret is required for Bitget', { exact: true }).isVisible()
        && await page.getByText('API passphrase is required for Bitget').isVisible()
    })
    await visit('/bots/create')
    await regression('B12 credentials validate on final submit, without errors on arrival', async () => {
      await page.getByLabel('Trading Mode').selectOption('live')
      await page.getByLabel('Bot Name').fill('Browser Regression')
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.getByLabel('Stop-loss (%)').fill('5')
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.getByLabel('API Key', { exact: true }).waitFor()
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const errors = page.locator('[id$="-form-item-message"]:visible')
      if (await errors.count()) return false
      await page.getByRole('button', { name: 'Create Bot' }).click()
      await page.getByText('API Key is required', { exact: true }).waitFor()
      return await errors.count() === 3
    })
    await regression('B13 API secret and passphrase inputs are labelled', async () =>
      await page.locator('input').and(page.getByLabel('API Secret', { exact: true })).count() === 1
      && await page.getByLabel('Password (API Passphrase)', { exact: true }).count() === 1)

    await regression('B13 dashboard has a single main landmark, a title and a labelled trade filter', async () => {
      await visit('/dashboard')
      await page.getByPlaceholder('Filter trades...').waitFor()
      return await page.getByRole('main').count() === 1
        && await page.title() === 'Dashboard | Tradebot'
        && await page.getByRole('textbox', { name: 'Filter trades' }).count() === 1
        && await page.getByRole('textbox', { name: 'Search logs' }).count() === 1
        && await page.getByRole('combobox', { name: 'Filter logs by type' }).count() === 1
    })
    await regression('B4 Activity Logs shows a webhook fill and honors type and text filters', async () => {
      if ((await fillWebhook()).status !== 200) return false
      await visit('/logs')
      await page.getByRole('cell', { name: 'Order filled', exact: true }).waitFor()
      await page.getByRole('textbox', { name: 'Search logs' }).fill('Order')
      await page.getByRole('combobox', { name: 'Filter logs by type' }).click()
      await page.getByRole('option', { name: 'Success' }).click()
      await screenshot('1106-activity-logs.png')
      return await page.getByRole('cell', { name: 'Order filled', exact: true }).isVisible()
        && await page.getByRole('cell', { name: 'Order placed', exact: true }).count() === 0
    })
    await regression('B13 bot deletion opens a labelled modal and Escape returns focus', async () => {
      await visit('/bots')
      const trigger = page.getByRole('button', { name: 'Delete Local B' })
      await trigger.click()
      const dialog = page.getByRole('dialog', { name: 'Delete Bot' })
      if (!await dialog.isVisible()) return false
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      return trigger.evaluate(button => button === document.activeElement)
    })

    let paperBot
    await regression('B10 a paper bot created in Chromium accepts a webhook fill without credential validation', async () => {
      await visit('/bots/create')
      let validationRequests = 0
      const track = req => {
        if (new URL(req.url()).pathname === '/api/exchange/validate') validationRequests++
      }
      page.on('request', track)
      try {
        await page.getByLabel('Bot Name').fill('Browser Paper')
        await page.getByRole('button', { name: 'Continue' }).click()
        await page.getByLabel('Stop-loss (%)').fill('5')
        await page.getByRole('button', { name: 'Continue' }).click()
        if (await page.getByLabel('API Key', { exact: true }).isVisible()) return false
        const responsePromise = page.waitForResponse(res => new URL(res.url()).pathname === '/api/bots' && res.request().method() === 'POST')
        await page.getByRole('button', { name: 'Create Bot' }).click()
        const response = await responsePromise
        const { data } = await response.json()
        if (response.status() !== 201 || data?.mode !== 'paper' || validationRequests) return false
        await visit('/bots')
        const card = page.getByRole('listitem').filter({ hasText: 'Browser Paper' })
        await card.getByRole('button', { name: 'Activate' }).click()
        await card.getByRole('button', { name: 'Pause' }).waitFor()
        const fill = await page.request.post(`${base}/api/webhook`, { data: {
          bot_id: data.id, secret: data.webhook_secret, symbol: data.pair, action: 'buy',
          price: 2500, amount: 0.25, alert_id: randomUUID(), ts: new Date().toISOString(),
        } })
        if (!fill.ok() || (await fill.json()).data.trade.size !== 0.25) return false
        paperBot = data.id
        return true
      } finally {
        page.off('request', track)
      }
    })
    await regression('B10 Assets shows the paper position without requesting exchange quotes', async () => {
      if (!paperBot) return false
      const outbound = []
      const track = req => {
        const url = new URL(req.url())
        if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname === '/api/exchange/market') {
          outbound.push(url.pathname)
        }
      }
      page.on('request', track)
      try {
        await page.setViewportSize({ width: 1280, height: 844 })
        await visit('/assets')
        const row = page.getByRole('row').filter({ hasText: 'Browser Paper' })
        await row.getByText('Paper balance', { exact: true }).waitFor()
        await row.getByText(/0\.2500/).waitFor()
        await screenshot('1106-paper-assets.png')
        return outbound.length === 0
      } finally {
        page.off('request', track)
      }
    })
  } finally {
    await browser.close()
  }
}
