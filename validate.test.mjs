import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const sourceUrl = 'https://example.org/guide'
const placeholder = {
  effectiveFrom: '2027-01-01',
  taxType: 'graduated',
  verified: false,
  brackets: { single: [], married_jointly: [], head_of_household: [] },
}
const table = {
  ...placeholder,
  brackets: { single: [[0, 0, 0.05]] },
  verified: true,
  sourceUrl,
}
const example = { state: 'NJ', source: 'Example 1', expected: 50 }

// Run the same command as the mirror without modifying the published data.
function validate(states, controls) {
  const root = mkdtempSync(join(tmpdir(), 'payroll-tables-'))
  try {
    const dir = join(root, 'data/tax/2027')
    mkdirSync(dir, { recursive: true })
    copyFileSync(new URL('./validate.mjs', import.meta.url), join(root, 'validate.mjs'))
    writeFileSync(join(root, 'data/source-checks.json'), '[]')
    for (const file of ['federal', 'fica'])
      writeFileSync(join(dir, file + '.json'), JSON.stringify({ year: 2027, sourceUrl }))
    writeFileSync(join(dir, 'state-income-tax.json'), JSON.stringify({ states }))
    if (controls !== undefined)
      writeFileSync(join(dir, 'control-examples.json'), JSON.stringify(controls))
    const result = spawnSync(process.execPath, ['validate.mjs'], { cwd: root, encoding: 'utf8' })
    if (result.error) throw result.error
    return result
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('a year can open before the first verified schedule arrives', () => {
  const nj = { ...table, verified: false, sourceNote: 'Awaiting a worked example' }
  const result = validate({ AL: [placeholder], NJ: [nj] })
  assert.equal(result.status, 0, result.stderr)
})

test('a verified schedule still needs a control that selects it', () => {
  const states = { AL: [placeholder], NJ: [table] }
  for (const controls of [undefined, []]) {
    const result = validate(states, controls)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /NJ .*no control example selects it/)
  }
  const result = validate(states, [example])
  assert.equal(result.status, 0, result.stderr)
})

test('only an exact placeholder can omit the source and explanation', () => {
  for (const entry of [
    { ...placeholder, verified: true },
    { ...placeholder, taxType: 'none' },
    { ...placeholder, brackets: { single: [] } },
    { ...placeholder, brackets: { ...placeholder.brackets, extra: [] } },
    { ...placeholder, brackets: table.brackets },
    { ...placeholder, rate: 0.05 },
    { ...placeholder, sourceUrl },
  ]) {
    const result = validate({ AL: [entry] }, [])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /names no source|does not say what is missing/)
  }
})

test('a populated unverified schedule needs both its source and its explanation', () => {
  const entry = { ...table, verified: false, sourceNote: 'Awaiting a worked example' }
  const noSource = validate({ AL: [placeholder], NJ: [{ ...entry, sourceUrl: undefined }] })
  assert.equal(noSource.status, 1)
  assert.match(noSource.stderr, /NJ .*names no source/)
  const noNote = validate({ AL: [placeholder], NJ: [{ ...entry, sourceNote: undefined }] })
  assert.equal(noNote.status, 1)
  assert.match(noNote.stderr, /NJ .*does not say what is missing/)
})

test('a control cannot select a placeholder', () => {
  const result = validate({ NJ: [placeholder] }, [example])
  assert.equal(result.status, 1)
  assert.match(result.stderr, /selects a placeholder/)
})

test('a placeholder must still carry a date string', () => {
  const result = validate({ AL: [{ ...placeholder, effectiveFrom: ['2027-01-01'] }] })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /effectiveFrom/)
})

test('a year without placeholders still requires its examples file', () => {
  const result = validate({
    AK: [{ effectiveFrom: '2027-01-01', taxType: 'none', verified: true, sourceUrl }],
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /control-examples.json/)
})
