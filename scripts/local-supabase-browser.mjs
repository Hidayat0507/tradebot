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

    await regression('B12 credentials validate on final submit, without errors on arrival', async () => {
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
  } finally {
    await browser.close()
  }
}
