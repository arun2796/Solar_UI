import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// Client UAT fixes for site surveys (December 2026): no invented defaults, the one recommended capacity, panel options,
// savings, "modified elsewhere" merging, reassignment version checks, settings labels and the maintenance PDF name.
//
// Runs against a LOCAL stack only: the web dev server (npm run dev, VITE_DEV_LOGIN=true) and a Development API with dev
// login on a local database, e.g. the isolated test database:
//   ConnectionStrings__Solar="Host=localhost;Port=55432;Database=solar_test;..." dotnet run   (in SolarMaintenance.Api)
// Every test creates its own survey task (customer name "E2E UAT …"). Skipped when the dev login is not available.
const API = process.env.E2E_API_URL ?? 'http://localhost:5000'
const ADMIN = process.env.E2E_DEV_ADMIN_EMAIL ?? 'admin@local'

let devAvailable = false
let token = ''
let engineers: { id: string; name: string; isActive: boolean; permissions?: string[] }[] = []

test.beforeAll(async ({ request }) => {
  try { devAvailable = (await request.get(`${API}/dev/users?role=admin`, { timeout: 5000 })).ok() } catch { devAvailable = false }
  if (!devAvailable) return
  const users = await (await request.get(`${API}/dev/users?role=admin`)).json() as { userId: string; email?: string }[]
  const admin = users.find(u => u.email === ADMIN) ?? users[0]
  token = ((await (await request.post(`${API}/dev/login`, { data: { userId: admin.userId } })).json()) as { accessToken: string }).accessToken
  engineers = await (await request.get(`${API}/engineers?active=true`, { headers: auth() })).json()
})

const auth = () => ({ Authorization: `Bearer ${token}` })
type Survey = { id: string; version: number; status: string; data: any; overrides: any; calculations: any; verdict: string | null }

const surveyWorkers = () => engineers.filter(e => e.isActive && (e.permissions ?? []).includes('surveys.work'))

async function createSurvey(request: APIRequestContext, name: string): Promise<Survey> {
  const eng = surveyWorkers()[0] ?? engineers[0]
  const r = await request.post(`${API}/surveys/tasks`, {
    headers: auth(),
    data: { customerType: 'Commercial', companyName: name, contactPerson: 'E2E Contact', contactPhone: '9876543210', siteAddress: 'E2E Street, Chennai', siteType: 'commercial', engineerId: eng.id },
  })
  expect(r.ok(), await r.text()).toBeTruthy()
  const created = await r.json() as Survey
  // the stored form: the visit, a 24-month consumption and a roof; nothing about shade or sunlight
  const s0 = { customerName: name, siteAddress: 'E2E Street, Chennai', siteType: 'commercial', dateOfVisit: '2026-12-22' }
  return putSurvey(request, created, { ...(created.data ?? {}), formVersion: 2, section0: s0, section2: { units24Months: 390200, tariffRateRsPerUnit: 9 }, section3: { availableAreaSqft: 82914 } }, null)
}

async function getSurvey(request: APIRequestContext, id: string): Promise<Survey> {
  return (await request.get(`${API}/surveys/${id}`, { headers: auth() })).json()
}

async function putSurvey(request: APIRequestContext, s: Survey, data: any, overrides: any): Promise<Survey> {
  const r = await request.put(`${API}/surveys/${s.id}`, { headers: auth(), data: { version: s.version, data, overrides } })
  expect(r.ok(), await r.text()).toBeTruthy()
  return r.json()
}

async function signIn(page: Page) {
  await page.goto('/login')
  await page.getByRole('button', { name: `Sign in as ${ADMIN}` }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible({ timeout: 20_000 })
}

async function openEdit(page: Page, id: string) {
  await page.goto(`/surveys/${id}`)
  await page.getByRole('button', { name: 'Edit Survey' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

const saveButton = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Save Survey Changes' })

test.describe('site survey UAT fixes', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!devAvailable, `dev login not available at ${API} (start the local API with a local database)`)
    await signIn(page)
  })

  test('shading: no invented sunlight or shadow answer; warnings explain themselves; NO clears shade values', async ({ page, request }) => {
    const s = await createSurvey(request, `E2E UAT shade ${Date.now()}`)
    const dialog = await openEdit(page, s.id)
    await dialog.getByRole('button', { name: '4. Shading & Sun' }).click()

    const observed = dialog.getByLabel('Shadow Observed on Roof')
    const pct = dialog.getByLabel('Shadow Area (% of Total Roof)')
    const sun = dialog.getByLabel('Measured shadow-free sunlight (hours/day) — leave blank if not measured')
    await expect(observed).toHaveValue('')
    await expect(sun).toHaveValue('')
    await expect(dialog.getByText(/No shadow warning/)).toBeVisible()

    await observed.selectOption('YES')
    await pct.fill('31')
    await expect(dialog.getByText(/Shade covers 31% of the area \(above 30%\)/)).toBeVisible()
    await pct.fill('30')
    await sun.fill('6')
    await expect(dialog.getByText(/No shadow warning/)).toBeVisible()
    await sun.fill('5')
    await expect(dialog.getByText(/Measured shadow-free sunlight is 5 hours a day \(below 6 hours\)/)).toBeVisible()
    await sun.fill('')

    await observed.selectOption('NO')
    await expect(pct).toBeDisabled()
    await expect(pct).toHaveValue('')

    await saveButton(page).click()
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 })

    const saved = await getSurvey(request, s.id)
    expect(saved.data.formVersion).toBe(2)
    expect(saved.data.section4.shadowObserved).toBe('NO')
    expect(saved.data.section4.shadowAreaPercent ?? null).toBeNull()
    expect(saved.data.section4.totalShadowFreeSunHours ?? null).toBeNull()
    expect(saved.calculations.shadowWarnings ?? []).toEqual([])
    // nothing else was invented on the way
    expect(saved.verdict).toBeNull()
    expect(saved.data.section2.phaseType ?? null).toBeNull()
    expect(saved.data.section3.roofCondition ?? null).toBeNull()
    expect(saved.data.section5 ?? null).toBeNull()
    expect(saved.overrides ?? null).toBeNull()
  })

  test('sizing: one recommendation, explicit estimate, panel options, actual array and savings', async ({ page, request }) => {
    const s = await createSurvey(request, `E2E UAT sizing ${Date.now()}`)
    const dialog = await openEdit(page, s.id)
    await dialog.getByRole('button', { name: '6. Sizing & Verdict' }).click()

    const kw = dialog.getByLabel('Recommended capacity (kW)')
    await expect(kw).toHaveValue('')
    await expect(dialog.getByText('Blank = Pending (no recommendation yet)')).toBeVisible()
    await dialog.getByRole('button', { name: 'Show estimate' }).click()
    await expect(dialog.getByText(/Estimate: the lower of the two = 133\.63 kW/)).toBeVisible()
    await expect(kw).toHaveValue('')                                       // never filled in by itself
    await dialog.getByRole('button', { name: /Use estimate \(133\.63 kW\)/ }).click()
    await expect(kw).toHaveValue('133.63')

    await kw.fill('800')
    await dialog.getByRole('button', { name: 'Choose panel' }).click()
    await expect(dialog.getByRole('combobox', { name: 'Panel rating (Wp)' })).toHaveValue('620')
    await expect(dialog.getByText(/Suggested: 1,291 panels/)).toBeVisible()
    await dialog.getByRole('combobox', { name: 'Panel rating (Wp)' }).selectOption('720')
    await dialog.getByLabel('Panels (count)').fill('1111')
    await expect(dialog.getByText(/Actual array: 799\.92 kWp/)).toBeVisible()
    await expect(dialog.getByText(/−0\.08 kW vs 800 kW recommendation/)).toBeVisible()
    await dialog.getByLabel('Panel technology').fill('TOPCon bifacial')
    await dialog.getByLabel('Monthly savings (₹)').fill('720000')
    await expect(dialog.getByText('Annual: ₹86,40,000 (monthly × 12)')).toBeVisible()
    await dialog.getByLabel('Include savings estimates in the PDF').check()
    await expect(dialog.getByText(/550|Mono PERC/)).toHaveCount(0)

    await saveButton(page).click()
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 })

    const saved = await getSurvey(request, s.id)
    expect(saved.overrides).toMatchObject({ overrideSystemSizeKw: 800, overrideNumberOfPanels: 1111, overrideMonthlySavingsRs: 720000 })
    expect(saved.overrides.overrideReason ?? null).toBeNull()
    expect(saved.data.section9).toMatchObject({ panelWp: 720, panelTechnology: 'TOPCon bifacial', includeFinancials: true })
    expect(saved.calculations).toMatchObject({ recommendedSystemSizeKw: 800, recommendationSource: 'manual', actualArrayKwp: 799.92 })

    // the detail page shows what was saved, labelled
    await expect(page.getByText('Entered by the engineer / office')).toBeVisible()
    await expect(page.getByText(/1,111 panels × 720 Wp · TOPCon bifacial/)).toBeVisible()
    await expect(page.getByText(/Actual array: 799\.92 kWp/)).toBeVisible()
    await expect(page.getByText('₹86,40,000')).toBeVisible()
    await expect(page.getByText(/Recorded: Not recorded/)).toBeVisible()

    // the list shows the recommendation
    await page.goto(`/surveys?q=${encodeURIComponent(saved.data.section0.customerName)}`)
    await expect(page.locator('tbody tr').first()).toContainText('800 kW')
  })

  test('the list shows Pending while no capacity is entered', async ({ page, request }) => {
    const name = `E2E UAT pending ${Date.now()}`
    await createSurvey(request, name)
    await page.goto(`/surveys?q=${encodeURIComponent(name)}`)
    await expect(page.locator('tbody tr').first()).toContainText('Pending')
  })

  test('modified elsewhere: other edits are merged, a clash asks Keep mine / Use theirs, versions stay checked', async ({ page, request }) => {
    const s = await createSurvey(request, `E2E UAT merge ${Date.now()}`)
    const dialog = await openEdit(page, s.id)

    // someone else saves an email while the office types a phone number
    const latest = await getSurvey(request, s.id)
    await putSurvey(request, latest, { ...latest.data, formVersion: 2, section1: { ...(latest.data.section1 ?? {}), email: 'site@example.com' } }, latest.overrides)
    await dialog.getByLabel('Mobile Phone (10 Digits)').fill('9123456780')
    await saveButton(page).click()
    await expect(dialog.getByText(/This survey was changed elsewhere while you were editing/)).toBeVisible({ timeout: 15_000 })
    await expect(dialog.getByRole('status').getByText('Email', { exact: true })).toBeVisible()
    await expect(dialog.getByLabel('Mobile Phone (10 Digits)')).toHaveValue('9123456780')
    await expect(dialog.getByLabel('Email Address')).toHaveValue('site@example.com')
    await saveButton(page).click()
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 })
    let saved = await getSurvey(request, s.id)
    expect(saved.data.section1).toMatchObject({ phone: '9123456780', email: 'site@example.com' })

    // both change the panel rating: the person chooses
    const dialog2 = await openEdit(page, s.id)
    saved = await getSurvey(request, s.id)
    await putSurvey(request, saved, { ...saved.data, formVersion: 2, section9: { ...(saved.data.section9 ?? {}), panelWp: 720 } }, saved.overrides)
    await dialog2.getByRole('button', { name: '6. Sizing & Verdict' }).click()
    await dialog2.getByRole('button', { name: 'Choose panel' }).click()
    await dialog2.getByRole('combobox', { name: 'Panel rating (Wp)' }).selectOption('610')
    await saveButton(page).click()
    const clash = dialog2.getByRole('group', { name: 'Resolve conflicting changes' })
    await expect(clash).toBeVisible({ timeout: 15_000 })
    const row = clash.getByRole('row', { name: /Panel rating \(Wp\)/ })
    await expect(row).toContainText('610')
    await expect(row).toContainText('720')
    await row.getByLabel('Keep mine').check()
    await clash.getByRole('button', { name: 'Save with these choices' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 })
    saved = await getSurvey(request, s.id)
    expect(saved.data.section9.panelWp).toBe(610)
  })

  test('reassign sends the version; a stale copy is refused with a clear message', async ({ page, request }) => {
    const workers = surveyWorkers()
    test.skip(workers.length < 2, 'needs two active engineers allowed to do surveys')
    const s = await createSurvey(request, `E2E UAT reassign ${Date.now()}`)
    await page.goto(`/surveys/${s.id}`)
    await page.getByRole('button', { name: 'Reassign', exact: true }).first().click()
    const dialog = page.getByRole('dialog')
    const current = await getSurvey(request, s.id)
    await putSurvey(request, current, { ...current.data, formVersion: 2, section8: { generalObservations: 'changed elsewhere' } }, current.overrides)
    const select = dialog.getByLabel('New Assigned Engineer *')
    const other = workers.find(w => w.id !== (current as unknown as { engineerId: string }).engineerId)!
    await select.selectOption(other.id)
    await dialog.getByRole('button', { name: 'Confirm Reassign' }).click()
    await expect(dialog.getByText(/changed elsewhere since you opened it/)).toBeVisible({ timeout: 15_000 })
    // the page behind refreshed: confirming again now works
    await dialog.getByRole('button', { name: 'Confirm Reassign' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 })
    expect((await getSurvey(request, s.id) as unknown as { engineerId: string }).engineerId).toBe(other.id)
  })

  test('settings: suggested photos never required; legacy panel Wp is not a default; generation is an assumption', async ({ page }) => {
    await page.goto('/settings/photos')
    await expect(page.getByRole('heading', { name: 'Suggested photos (checklist only — never required to finish a survey)' })).toBeVisible({ timeout: 15_000 })
    await page.goto('/settings/calculations')
    await expect(page.getByText('Legacy (older app versions only)')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByLabel(/Generation assumption \(units per kW per day\)/)).toBeVisible()
  })

  test('maintenance PDF downloads as {client}_PMC-{yyyy}-{ddMM}.pdf', async ({ page, request }) => {
    const list = await (await request.get(`${API}/reports?pageSize=5`, { headers: auth() })).json() as { items: { id: string; clientName: string; visitDate: string }[] }
    const r = list.items?.[0]
    test.skip(!r, 'no maintenance report in this database')
    await page.goto(`/reports/${r.id}`)
    await expect(page.getByText('PDF preview')).toBeVisible({ timeout: 15_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    // headless Chromium "downloads" the preview iframe's PDF under a random name: wait for the button's download only
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60_000, predicate: d => !/^[0-9a-f-]{36}\.pdf$/i.test(d.suggestedFilename()) }),
      page.getByRole('button', { name: 'PDF', exact: true }).click(),
    ])
    const [y, m, d] = r.visitDate.slice(0, 10).split('-')
    expect(download.suggestedFilename()).toMatch(new RegExp(`_PMC-${y}-${d}${m}\\.pdf$`))
  })

  test('survey photos load as images (sent with the sign-in token)', async ({ page, request }) => {
    const s = await createSurvey(request, `E2E UAT photo ${Date.now()}`)
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
    const up = await request.post(`${API}/surveys/${s.id}/photos`, {
      headers: auth(),
      multipart: { sectionNumber: '3', tag: 'roof', file: { name: 'roof.png', mimeType: 'image/png', buffer: png } },
    })
    expect(up.ok()).toBeTruthy()
    await page.goto(`/surveys/${s.id}`)
    const img = page.getByRole('img', { name: 'Survey photo' })
    await expect(img).toBeVisible()
    await expect.poll(() => img.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  })

  test('SV-0004: an old survey shows no 550 Wp and no shadow warning; saving keeps them blank; a rating can be chosen', async ({ page, request }) => {
    const created = await createSurvey(request, `E2E UAT legacy ${Date.now()}`)
    // what the old version stored: no form version, the old app's 550 Wp, the old editor's 4 hours of sunlight
    const legacyData = { ...created.data, formVersion: null, section4: { shadowObserved: 'NO', totalShadowFreeSunHours: 4 }, section9: { panelWp: 550, numberOfPanels: 1111, systemSizeKw: 800 } }
    const legacy = await putSurvey(request, created, legacyData, { overrideSystemSizeKw: 800, overrideNumberOfPanels: 1111 })
    expect(legacy.data.section9.panelWp).toBe(550)
    expect(legacy.calculations.panelWpUsed ?? null).toBeNull()
    expect(legacy.calculations.isShadowRisk).toBe(false)

    await page.goto(`/surveys/${legacy.id}`)
    await expect(page.getByText('1,111 panels · panel rating (Wp) not chosen')).toBeVisible()
    await expect(page.getByText(/550 Wp/)).toHaveCount(0)
    await expect(page.getByText(/Shadow Warning/i)).toHaveCount(0)
    await expect(page.getByText(/older version/)).toHaveCount(0)

    await page.getByRole('button', { name: 'Edit Survey' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '4. Shading & Sun' }).click()
    await expect(dialog.getByLabel('Measured shadow-free sunlight (hours/day) — leave blank if not measured')).toHaveValue('')
    await dialog.getByRole('button', { name: '6. Sizing & Verdict' }).click()
    await expect(dialog.getByLabel('Recommended capacity (kW)')).toHaveValue('800')
    await expect(dialog.getByRole('button', { name: 'Choose panel' })).toBeVisible()      // no rating chosen
    await saveButton(page).click()
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 })
    const saved = await getSurvey(request, legacy.id)
    expect(saved.data.formVersion).toBe(2)
    expect(saved.data.section9.panelWp ?? null).toBeNull()
    expect(saved.data.section4.totalShadowFreeSunHours ?? null).toBeNull()
    expect(saved.overrides.overrideNumberOfPanels).toBe(1111)

    // the panel rating is entered next to the panel count
    const again = await openEdit(page, legacy.id)
    await again.getByRole('button', { name: '6. Sizing & Verdict' }).click()
    await again.getByRole('button', { name: 'Choose panel' }).click()
    await again.getByRole('combobox', { name: 'Panel rating (Wp)' }).selectOption('720')
    await expect(again.getByText(/Actual array: 799\.92 kWp/)).toBeVisible()
    await saveButton(page).click()
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByText('1,111 panels × 720 Wp')).toBeVisible()
  })

  test('status dialog offers only the next steps', async ({ page, request }) => {
    const s = await createSurvey(request, `E2E UAT status ${Date.now()}`)
    await page.goto(`/surveys/${s.id}`)
    await page.getByRole('button', { name: 'Review / Change Status' }).click()
    const options = await page.getByRole('dialog').getByRole('combobox').first().locator('option').allTextContents()
    expect(options.join('|')).not.toMatch(/Won|Lost|Proposal|Submitted/)      // a draft is submitted from the app
    const r = await request.post(`${API}/surveys/${s.id}/status`, { headers: auth(), data: { status: 'won' } })
    expect(r.status()).toBe(409)
  })
})
