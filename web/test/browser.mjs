// Drives the real website in Chromium against the mock API. Needs Playwright (not a dependency of this project):
//   npm i -g playwright && npx playwright install chromium     (or set PLAYWRIGHT_MODULE_DIR to a folder containing node_modules/playwright)
//   npm run test:browser
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { mockServer } from './mock-api.mjs';

const require = createRequire(process.env.PLAYWRIGHT_MODULE_DIR ? `${process.env.PLAYWRIGHT_MODULE_DIR.replace(/\/?$/, '/')}` : import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

process.env.PORT = '5188'; process.env.API_PROXY = 'http://127.0.0.1:4011';
const { server: web } = await import('../dev-server.mjs');
await new Promise((r) => mockServer.listen(4011, r));
await new Promise((r) => web.listen(5188, r));
const BASE = 'http://127.0.0.1:5188';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { if (ok) { pass++; console.log(`  ok   ${name}`); } else { fail++; console.log(`  FAIL ${name} ${extra}`); } };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|fonts\.g/.test(m.text())) problems.push(`console: ${m.text()}`); });
page.on('dialog', (d) => d.accept());
const shot = (n) => SHOTS && page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true });
const text = (sel) => page.locator(sel).first().innerText();
const go = async (path) => { await page.goto(BASE + path); await page.waitForLoadState('networkidle'); };
const nav = (href) => page.locator(`a[href="${href}"]`).first().click();

try {
  console.log('== public site');
  await go('/');
  check('landing renders hero', /Land rent, collected openly/.test(await text('h1')));
  check('landing lists live states only', (await page.locator('#state option').allInnerTexts()).join('|') === 'Choose your state|Benue|Nasarawa');
  await page.selectOption('#state', 'BN'); await page.fill('#file', 'BN/MK/0012/2004'); await shot('landing');
  await page.click('button:has-text("Find my bill")'); await page.waitForURL(/\/pay\?state=BN/);
  await page.waitForSelector('text=Title found');
  check('pay: title found', /BN\/MK\/0012\/2004/.test(await text('main')));
  check('pay: shows overdue bill with penalty and fee', /Late payment penalty/.test(await text('main')) && /₦54,620/.test(await text('main')));
  check('pay: paid bill has no pay button', (await page.locator('button:has-text("Pay ₦")').count()) === 1);
  await shot('pay');
  await page.click('button:has-text("Pay ₦54,620")');
  await page.waitForURL(/payment\/callback\?reference=REF-123/);
  await page.waitForSelector('text=Confirming your payment');
  await page.waitForSelector('text=Payment received', { timeout: 9000 });
  check('callback: polls until the receipt exists', /SLR-BN-2026-A1B2C3D4/.test(await text('main')));
  await shot('callback');
  await page.click('text=View verification page'); await page.waitForURL(/\/r\/SLR-BN-2026-A1B2C3D4/);
  await page.waitForSelector('text=Receipt verified');
  check('verify: receipt details', /Benue/.test(await text('main')) && /₦54,120\.00/.test(await text('main')));
  await shot('verify');
  await go('/r/NOPE-1'); await page.waitForSelector('text=Receipt not found');
  check('verify: unknown receipt', true);
  await go('/verify'); await page.fill('#rn', 'slr-bn-2026-a1b2c3d4'); await page.click('button:has-text("Verify")'); await page.waitForSelector('text=Receipt verified');
  check('verify: typed number is upper-cased', true);
  await go('/pay?state=BN&file_no=BN/XX/9999'); await page.waitForSelector('text=We could not find that title');
  check('pay: unknown title explains itself', true);
  await go('/r/SLR-BN-2026-A1B2C3D4');
  check('deep link survives a reload', /Receipt verified/.test(await text('main')));
  await go('/nowhere'); check('unknown path shows not found', /Page not found/.test(await text('main')));

  console.log('== staff sign-in');
  await go('/staff/defaulters');
  check('signed-out staff url goes to sign-in', page.url().endsWith('/staff/login'));
  await page.fill('#email', 'admin.bn@slirms.test'); await page.fill('#pw', 'ChangeMe123!'); await page.click('button:has-text("Sign in")');
  await page.waitForURL(`${BASE}/staff/defaulters`);
  check('sign-in returns to the page that was asked for', /Defaulters/.test(await text('h1')));
  check('defaulters table', /BN\/MK\/0012\/2004/.test(await text('main')) && /₦54,120/.test(await text('main')));
  const dl = page.waitForEvent('download'); await page.click('button:has-text("Export CSV")').catch(() => {}); await dl.catch(() => {});
  await nav('/staff'); await page.waitForSelector('text=Collection by LGA');
  check('dashboard stats', /₦98\.4M/.test(await text('main')) && /62%/.test(await text('main')));
  check('dashboard chart has 12 bars', (await page.locator('svg.chart rect.bar-rect').count()) === 12);
  await shot('dashboard');
  await page.selectOption('select[aria-label="LGA"]', 'l-mk'); await page.waitForSelector('text=Selected LGA');
  check('dashboard LGA filter', true);

  console.log('== titles');
  await nav('/staff/titles'); await page.waitForSelector('text=Showing 1 to 25 of 31');
  await page.click('button:has-text("Next")'); await page.waitForSelector('text=Showing 26 to 31 of 31');
  check('titles pager', true);
  await page.selectOption('select[aria-label="Status"]', 'NEEDS_REVIEW'); await page.waitForSelector('text=Showing 1 to 1 of 1');
  check('titles status filter keeps address', page.url().endsWith('/staff/titles?status=NEEDS_REVIEW'));
  await page.click('button:has-text("Edit")'); await page.waitForSelector('[role=dialog]');
  check('edit modal shows review flags', /No rent set/.test(await text('[role=dialog]')));
  await shot('title-edit');
  await page.fill('#rent', '45000'); await page.selectOption('#status', 'ACTIVE'); await page.click('[role=dialog] button:has-text("Save")');
  await page.waitForSelector('[role=dialog]', { state: 'detached' });
  check('edit modal closes after saving', true);
  await page.selectOption('select[aria-label="Status"]', ''); await page.fill('input[aria-label^="Search"]', 'Owner 7'); await page.waitForSelector('text=Showing 1 to 1 of 1');
  check('titles search', /Owner 7/.test(await text('main')));

  console.log('== payments, upload');
  await nav('/staff/payments'); await page.waitForSelector('text=Mismatch');
  check('payments list', /SLR-REF-0001/.test(await text('main')));
  await nav('/staff/upload');
  await page.setInputFiles('#file', { name: 'parcels.csv', mimeType: 'text/csv', buffer: Buffer.from('PLOT_NO,OWNER,LGA_NAME,LANDUSE\nBN/MK/9001/2020,A,Makurdi,Residential\n') });
  await page.click('button:has-text("Read file")'); await page.waitForSelector('text=Match your columns');
  check('upload: columns suggested', (await page.locator('select[aria-label="Column for File number"]').inputValue()) === 'PLOT_NO');
  check('upload: no-rate warning', /Set rates first/.test(await text('main')));
  await page.selectOption('select[aria-label="Column for LGA"]', ''); 
  check('upload: Check file disabled while a required field is missing', await page.locator('button:has-text("Check file")').isDisabled());
  await page.selectOption('select[aria-label="Column for LGA"]', 'LGA_NAME');
  await page.click('button:has-text("Check file")'); await page.waitForSelector('text=Values we could not place');
  await page.selectOption('select[aria-label="Treat North Bank as"]', 'Makurdi');
  await shot('upload-review');
  await page.fill('#sa', 'My mapping'); await page.click('button:has-text("Import 2 titles")'); await page.waitForSelector('text=Import complete');
  check('upload: finished', /2 added/.test(await text('main')));

  console.log('== settings, users');
  await nav('/staff/settings'); await page.waitForSelector('text=Ground rent rates'); await page.waitForSelector('#sn');
  check('settings: state form populated', (await page.inputValue('#sn')) === 'Benue State');
  check('settings: state settings read-only for a state admin', await page.locator('#sn').isDisabled());
  await page.waitForSelector('text=to create');
  check('settings: billing preview', /10\s+to create/.test(await text('main')));
  await page.click('button:has-text("Generate bills")'); await page.waitForSelector('text=10 bills created');
  await page.fill('input[aria-label="Rate per square metre"]', '75'); await page.click('button:has-text("Save rates")'); await page.waitForSelector('text=Rates saved');
  check('settings: example uses live values', /₦45,000 a year/.test(await text('main')));
  await shot('settings');
  await nav('/staff/users'); await page.waitForSelector('text=Makurdi Officer');
  await page.click('button:has-text("Add user")'); await page.fill('#un', 'Ada Obi'); await page.fill('#ue', 'ada@slirms.test'); await page.selectOption('#ul', 'l-mk');
  await page.click('button:has-text("Create account")'); await page.waitForSelector('text=Temp-pass-8841');
  check('users: temporary password shown once', true);
  await page.click('button:has-text("Done")');
  await page.locator('button:has-text("Reset")').first().click(); await page.waitForSelector('text=Reset-pass-1177'); await page.click('button:has-text("Done")');
  await page.locator('button:has-text("Deactivate")').first().click(); await page.waitForSelector('text=Deactivated');
  check('users: deactivate', true);
  await nav('/staff/gis'); await page.waitForSelector('text=Benue parcels');
  check('gis: state admin cannot connect', (await page.locator('button:has-text("Connect a GIS")').count()) === 0);
  await page.click('button:has-text("Preview changes")'); await page.waitForTimeout(400);
  await page.locator('button:has-text("Details")').first().click(); await page.waitForSelector('text=What changed');
  check('gis: run details show before/after', /₦40,000/.test(await text('[role=dialog]')) && /₦45,100/.test(await text('[role=dialog]')));
  await page.keyboard.press('Escape'); await page.waitForSelector('[role=dialog]', { state: 'detached' });
  check('modal closes on Escape', true);
  await shot('gis');

  console.log('== account, mobile menu, sign out');
  await nav('/staff/account'); await page.fill('#cur', 'x'); await page.fill('#new', 'short');
  check('account: live password hint', /at least 10/.test(await text('main')));
  await page.fill('#new', 'River-stone-482'); await page.fill('#again', 'nope');
  check('account: mismatch disables the button', await page.locator('button:has-text("Change password")').isDisabled());
  await page.setViewportSize({ width: 390, height: 800 });
  await page.click('button[aria-label="Open menu"]'); check('mobile: sidebar opens', await page.locator('.sidebar.open').count() === 1); await shot('mobile-menu');
  await page.click('button[aria-label="Close menu"]');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('button:has-text("Sign out")'); await page.waitForURL(/staff\/login/);
  check('sign out returns to sign-in', true);
  await page.fill('#email', 'admin.bn@slirms.test'); await page.fill('#pw', 'x'); await page.click('button:has-text("Sign in")'); await page.waitForURL(/\/staff\/account/);
  await page.click('button:has-text("Sign out")');
  await page.fill('#email', 'nobody@x.test'); await page.fill('#pw', 'x'); await page.click('button:has-text("Sign in")'); await page.waitForSelector('text=Invalid credentials');
  check('sign-in: wrong credentials explained', true);

  console.log('== forced password change, super admin');
  await page.fill('#email', 'new@slirms.test'); await page.fill('#pw', 'x'); await page.click('button:has-text("Sign in")'); await page.waitForURL(/staff\/account/);
  await nav('/staff/titles').catch(() => {});
  await page.waitForTimeout(300);
  check('temporary password: every other staff page redirects to account', page.url().endsWith('/staff/account') && /Choose your password/.test(await text('h1')));
  await page.fill('#cur', 'Temp-pass-1'); await page.fill('#new', 'River-stone-482'); await page.fill('#again', 'River-stone-482'); await page.click('button:has-text("Change password")');
  await page.waitForURL(`${BASE}/staff`); check('changing the password unlocks the console', true);
  await page.click('button:has-text("Sign out")'); await page.waitForURL(/staff\/login/);
  await page.fill('#email', 'super@slirms.test'); await page.fill('#pw', 'x'); await page.click('button:has-text("Sign in")'); await page.waitForURL(`${BASE}/staff`);
  await page.waitForSelector('text=Collection by LGA');
  check('super admin: state picker lists live states', (await page.locator('select[aria-label="State"] option').allInnerTexts()).join('|') === 'Benue|Nasarawa');
  await nav('/staff/settings'); await page.waitForSelector('#sn');
  check('super admin can edit state settings', !(await page.locator('#sn').isDisabled()));
  await nav('/staff/gis'); await page.click('button:has-text("Connect a GIS")'); await page.fill('#gn', 'Test GIS'); await page.fill('#gu', 'https://gis.example.org/layer/0');
  await page.selectOption('#ga', 'BEARER'); check('gis editor: credential field appears', await page.locator('#gk').isVisible());
  await page.click('button:has-text("Test connection")'); await page.waitForSelector('text=Connected.');
  await shot('gis-editor');
  await page.click('button:has-text("Save connection")'); await page.waitForSelector('[role=dialog]', { state: 'detached' }); await page.waitForSelector('text=Test GIS');
  check('gis: connection saved and listed', true);
} catch (e) {
  fail++; console.log(`  FAIL (stopped) ${e.message.split('\n')[0]}`); await shot('failure').catch(() => {});
}

check('no console errors or uncaught exceptions', problems.length === 0, '\n       ' + problems.slice(0, 5).join('\n       '));
await browser.close(); web.close(); mockServer.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
