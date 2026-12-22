// Run: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { productionApiUrlProblem } = createRequire(import.meta.url)('../../config/productionGuard.js')

test('production builds accept only the deployed HTTPS API', () => {
  assert.equal(productionApiUrlProblem('https://solar-api.runasp.net'), null)
  for (const bad of [
    'https://REPLACE-WITH-YOUR-API-HOST', 'https://Your-API.example.com', 'HTTPS://SOLAR.EXAMPLE.NET', 'http://solar-api.runasp.net',
    'https://localhost:5001', 'https://192.168.1.53:5000', 'https://10.0.2.2:5000', 'https://LOCALHOST', '', 'https://', 'not a url',
  ]) assert.ok(productionApiUrlProblem(bad), `${bad} must be refused`)
})

test('the EAS production profiles use the deployed API', async () => {
  const { readFileSync } = await import('node:fs')
  const eas = JSON.parse(readFileSync(new URL('../../eas.json', import.meta.url), 'utf8'))
  for (const name of ['production', 'production-apk'])
    assert.equal(productionApiUrlProblem(eas.build[name].env.EXPO_PUBLIC_API_URL), null, `${name}: ${eas.build[name].env.EXPO_PUBLIC_API_URL}`)
})
