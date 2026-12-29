/** Hosted-mode browser integration against the real Production-hosted test API.
 * Run only with a disposable test database. API responses are never mocked.
 */
import {mockMapTiles} from './map-browser-network.mjs';
import assert from 'node:assert/strict';
import {editorField,editorSave,choosePropertyType,fillRoomBound} from './editor-browser-helpers.mjs';
import {withTestAddress} from '../backend/smoke-address.mjs';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const modulePath = process.env.PLAYWRIGHT_MODULE;
const playwrightUrl = modulePath
  ? (modulePath.startsWith('file:') ? modulePath : pathToFileURL(resolve(modulePath)).href)
  : new URL('../.local/browser-tests/node_modules/playwright/index.mjs', import.meta.url).href;
const {chromium} = await import(playwrightUrl);
const origin = new URL(process.argv[2] || 'http://127.0.0.1:3000').origin;
const screenshots = resolve('.local/browser-tests/screenshots');
const viewports = [
  {name: 'desktop', width: 1280, height: 900, touch: false},
  {name: 'tablet', width: 800, height: 1100, touch: true},
  {name: 'mobile', width: 390, height: 844, touch: true}
];

async function serverState(page) {
  return page.evaluate(async () => {
    const model = (await import('/api.js')).getModel();
    return model ? model.getState() : null;
  });
}

async function navigate(page, interact, destination, viewport) {
  // A write ACK may update the header before its destination finishes rendering.
  // Open the current drawer only after that render, rather than toggling an old one.
  await page.waitForFunction(() => document.getElementById('workspace-refresh-status')?.hidden === true && !!document.getElementById('sidebar') && !document.querySelector('#modal-root .modal') && !document.querySelector('.workspace-candidates-loading'));
  if (viewport.width <= 720) {
    if (!await page.locator('#sidebar').evaluate(element => element.classList.contains('open'))) await interact(page.locator('.mobile-menu'));
    await page.waitForFunction(() => document.getElementById('sidebar')?.classList.contains('open') && document.getElementById('workspace-refresh-status')?.hidden === true);
  }
  await interact(page.locator(`.nav-button[data-page="${destination}"]`));
  await page.waitForFunction(expected => location.hash === `#${expected}`, destination);
}

async function chooseLocation(page, interact, query, id) {
  await page.locator('#location-input').fill(query);
  await interact(page.locator(`#location-options [data-location-id="${id}"]`));
  assert.equal(await page.locator('#location-input').inputValue(), '');
}

async function verifyViewport(browser, viewport) {
  const context = await browser.newContext({
    viewport: {width: viewport.width, height: viewport.height},
    hasTouch: viewport.touch, reducedMotion: 'reduce'
  });
  await mockMapTiles(context);
  // Match the other functional browser suites: a late third-party font swap
  // must not move the form between the touch action's hit test and its tap.
  await context.route('https://fonts.googleapis.com/**', route => route.abort());
  await context.route('https://fonts.gstatic.com/**', route => route.abort());
  // Emulate the one public file changed by prepare-site.mjs; every API call
  // continues through the real web proxy and the real MySQL-backed API.
  await context.route(`${origin}/runtime-config.js`, route => route.fulfill({
    status: 200, contentType: 'text/javascript; charset=utf-8',
    headers: {'Cache-Control': 'no-store'},
    body: 'globalThis.OTTHONRA_CONFIG = Object.freeze({mode: "api", environment: "test"});\n'
  }));
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(30000);
  const errors = [], paymentRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/credits/checkout' || url.hostname === 'checkout.stripe.com') paymentRequests.push(url.pathname);
  });
  const interact = locator => viewport.touch ? locator.tap() : locator.click();
  const suffix = `${Date.now()}-${viewport.name}-${Math.random().toString(16).slice(2)}`;
  const email = `hosted-${suffix}@example.test`, password = 'Teszt6';
  const firstName='Anna',lastName=viewport.name==='mobile'?'':'Titkosvezetéknév';
  const title = `Felhős keresés – ${suffix}`;
  try {
    await page.goto(origin + '/#login', {waitUntil: 'domcontentloaded'});
    await page.locator('#hosted-auth-form').waitFor();
    assert.equal(await page.locator('.sidebar').count(), 0, 'A guest must not see a demo workspace');
    assert.equal(await page.locator('input[name="baseUrl"]').count(), 0, 'Hosted users must not select a backend URL');
    assert.equal(await page.locator('[data-action="reset"]').count(), 0);
    assert.match(await page.locator('#app').innerText(), /Tesztkörnyezet/);
    assert.doesNotMatch(await page.locator('#app').innerText(), /Demó munkatér|Vissza a demóhoz/);
    assert.equal(await serverState(page), null);

    await interact(page.locator('[data-action="auth-mode"][data-mode="register"]'));
    assert.equal(new URL(page.url()).hash, '#register', 'The registration action must switch the auth route');
    await page.getByRole('heading', {name: 'Hozd létre a fiókodat.', exact: true}).waitFor();
    await page.locator('#f-name').fill(firstName);
    await page.locator('#f-lastName').fill(lastName);
    assert.equal(await page.locator('#f-name').getAttribute('name'),'firstName');
    assert.equal(await page.locator('#f-name').evaluate(element=>element.required),true);
    assert.equal(await page.locator('#f-lastName').getAttribute('name'),'lastName');
    assert.equal(await page.locator('#f-lastName').evaluate(element=>element.required),false);
    const nameLayout=await page.locator('.registration-name-row').evaluate(row=>{
      const last=row.querySelector('[name="lastName"]').getBoundingClientRect(),first=row.querySelector('[name="firstName"]').getBoundingClientRect();
      return {ordered:last.left<first.left,aligned:Math.abs(last.top-first.top)<=1};
    });
    assert.ok(nameLayout.ordered&&nameLayout.aligned,'Family name and given name stay side by side, with aligned inputs');
    assert.equal(await page.locator('#f-phone').evaluate(element=>element.required),true);
    assert.doesNotMatch(await page.locator('#hosted-auth-form').innerText(),/Tedd közzé, mit kínálsz vagy keresel\./);
    for(const id of ['f-phone','f-email','f-lastName']){
      const privacy=await page.locator('#'+id+'-privacy').evaluate((helper,id)=>{
        const icon=helper.querySelector('svg'),hint=helper.querySelector('span'),row=helper.parentElement,label=row.querySelector('label');
        const control=document.getElementById(id);
        const labelBox=label.getBoundingClientRect(),helpBox=helper.getBoundingClientRect(),inputBox=control.getBoundingClientRect(),iconBox=icon.getBoundingClientRect();
        const hintBox=hint.getBoundingClientRect();
        return {text:helper.textContent,hintClass:hint.className,hintWidth:hintBox.width,hintHeight:hintBox.height,rowClass:row.className,labelFor:label.htmlFor,inputAfterRow:row.nextElementSibling===control,
          beside:helpBox.left>=labelBox.right-1,wrapped:helpBox.top>=labelBox.bottom-1&&helpBox.left>=labelBox.left-1,
          above:helpBox.bottom<=inputBox.top+1&&labelBox.bottom<=inputBox.top+1,
          width:iconBox.width,height:iconBox.height,color:getComputedStyle(helper).color,iconColor:getComputedStyle(icon).color,
          pageWidth:document.documentElement.scrollWidth,viewportWidth:document.documentElement.clientWidth};
      },id);
      assert.equal(privacy.text,'Rejtve marad');
      assert.equal(privacy.hintClass,'sr-only');assert.ok(privacy.hintWidth<=1&&privacy.hintHeight<=1,'Only the red lock remains visibly beside the registration field');
      assert.equal(privacy.rowClass,'phone-label-row');assert.equal(privacy.labelFor,id);assert.equal(privacy.inputAfterRow,true);
      assert.ok((privacy.beside||(id==='f-lastName'&&privacy.wrapped))&&privacy.above,
        'Privacy stays above the input; the two-column surname label may wrap its explanation on narrow screens');
      assert.equal(privacy.width,18);assert.equal(privacy.height,18);assert.equal(privacy.iconColor,privacy.color);
      const [red,green,blue]=privacy.color.match(/\d+/g).map(Number);assert.ok(red>green&&red>blue,'The privacy text and its smaller lock are red');
      assert.ok(privacy.pageWidth<=privacy.viewportWidth+1,'The inline privacy explanation must not cause horizontal overflow');
    }
    assert.equal(await page.locator('.registration-privacy-notice').innerText(),'Elérhetőségeid rejtve maradnak. Te döntöd el, hogy kivel akarod felvenni a kapcsolatot. Adataidat sem ingatlanirodának, sem egyéb harmadik félnek nem adjuk ki.');
    const noticeStyle=await page.locator('.registration-privacy-notice').evaluate(notice=>{
      const style=getComputedStyle(notice),lock=getComputedStyle(notice.querySelector('svg')),label=getComputedStyle(document.querySelector('label[for="f-phone"]'));
      return {color:style.color,lockColor:lock.color,size:parseFloat(style.fontSize),labelSize:parseFloat(label.fontSize),fieldColor:getComputedStyle(document.getElementById('f-phone-privacy')).color};
    });
    assert.equal(noticeStyle.color,noticeStyle.fieldColor);assert.equal(noticeStyle.lockColor,noticeStyle.fieldColor);
    assert.ok(noticeStyle.size>12&&noticeStyle.size<noticeStyle.labelSize,'The shared red privacy explanation is slightly larger than before and smaller than field labels');
    assert.equal(await page.locator('.registration-privacy-notice>svg').count(),1);
    assert.equal(await page.locator('.registration-privacy-notice').evaluate(element=>element.nextElementSibling.id==='f-accountType'),true);
    assert.equal((await page.locator('.auth-required-legend').innerText()).trim(),'*: kötelezően kitöltendő mező');
    assert.equal(await page.locator('.auth-required-legend').evaluate(element=>element.previousElementSibling.id==='hosted-auth-form'),true);
    assert.equal(await page.locator('#f-password').getAttribute('minlength'),'6');
    assert.equal(await page.locator('#f-phone').getAttribute('placeholder'),'pl. +36 30 123 4567');
    assert.equal(await page.locator('#f-email').getAttribute('placeholder'),'pl. pelda@example.com');
    assert.equal(await page.locator('#f-password').getAttribute('placeholder'),'Legalább 6 karakter');
    await page.locator('#f-phone').fill('+36 30 555 0147');
    await page.locator('#f-email').fill(email);
    await page.locator('#f-password').fill(password);
    const registration = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/register' && response.request().method() === 'POST');
    await interact(page.locator('#hosted-auth-form button[type="submit"]'));
    assert.equal((await registration).status(), 200, 'Registration must reach the real API');
    await page.locator('#email-verification-form').waitFor();assert.equal(new URL(page.url()).hash,'#verify-email');assert.equal(await page.locator('#sidebar,#workspace-active-profile').count(),0,'An unconfirmed registration cannot open the private workspace');
    const captureKey=process.env.Tests__EmailCaptureKey||process.env.OTTHONRA_EMAIL_CAPTURE_KEY;assert.ok(captureKey,'The disposable TEST API must provide an email-capture key');
    const pendingToken=await page.evaluate(()=>JSON.parse(localStorage.getItem('otthonra.api')).token);
    const captured=await page.request.get(origin+'/api/auth/test/email-code?purpose=verify',{headers:{Authorization:'Bearer '+pendingToken,'X-Email-Capture-Key':captureKey}});assert.equal(captured.status(),200,'The authenticated TEST-only capture provides this pending account code');const capturedCode=(await captured.json()).code;assert.match(capturedCode,/^[0-9]{6}$/);
    await page.locator('#email-verification-code').fill(capturedCode);const verified=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/auth/verify-email'&&response.request().method()==='POST');await interact(page.locator('#email-verification-form button[type="submit"]'));assert.equal((await verified).status(),200);
    await page.getByRole('heading', {name: 'Mivel induljon a következő fejezet?', exact: true}).waitFor();
    assert.equal(await page.locator('#hosted-auth-form').count(), 0);
    const fresh = await serverState(page);
    assert.equal(fresh.user.email, email);
    assert.equal(fresh.user.firstName,firstName);assert.equal(fresh.user.lastName,lastName);
    assert.equal(fresh.user.name,[lastName,firstName].filter(Boolean).join(' '));
    assert.equal(fresh.credits, 0);
    assert.equal(fresh.active.id, null);
    assert.equal(fresh.searches.length, 0);
    assert.equal(fresh.properties.length, 0);

    await navigate(page, interact, 'searches', viewport);
    await page.locator('.page-heading [data-action="new"][data-kind="search"]').waitFor();
    await interact(page.locator('.page-heading [data-action="new"][data-kind="search"]'));
    await page.locator('#onboarding-page #entity-form').waitFor();
    assert.equal(new URL(page.url()).hash, '#onboarding');
    assert.equal(await page.locator('.modal #entity-form,#sidebar').count(), 0, 'Authenticated creation uses the shared standalone wizard');
    await page.locator('#editor-step-0').waitFor({state: 'visible'});
    assert.equal(await page.locator('#entity-form').getAttribute('data-editor-current-step'), '0');
    await chooseLocation(page, interact, 'Debrecen', 'city:Debrecen');
    await chooseLocation(page, interact, 'Budapest V. kerület', 'district:Budapest:5');
    await choosePropertyType(page, 'Lakás', interact);
    await (await editorField(page, '#f-maxPrice')).fill('90');
    await (await editorField(page, '#f-minArea')).fill('40');
    await fillRoomBound(page,'minRooms','1',interact);
    await (await editorField(page, '#f-title')).fill(title);
    const save = page.waitForResponse(response => new URL(response.url()).pathname === '/api/searches' && response.request().method() === 'POST');
    await editorSave(page, interact);
    assert.equal((await save).status(), 201);
    await page.getByRole('heading', {name: 'Elkészült a keresésed.', exact: true}).waitFor();
    assert.equal(new URL(page.url()).hash, '#searches');
    assert.equal(await page.locator('#onboarding-page #entity-form').count(), 0, 'The saved wizard returns to the searches workspace before explicit activation');
    const savedState = await serverState(page), saved = savedState.searches.find(item => item.title === title);
    assert.ok(saved, 'The saved search must exist in MySQL before confirmation');
    assert.deepEqual(saved.locationIds, ['city:Debrecen', 'district:Budapest:5']);
    assert.equal(saved.minPrice, null); assert.equal(saved.maxArea, null); assert.equal(saved.maxRooms, null);
    assert.equal(savedState.active.id, null, 'Saving must not implicitly activate the search');
    const publicListing=await page.evaluate(async key=>{
      const response=await fetch('/api/public/listings/search/'+encodeURIComponent(key));
      return {status:response.status,body:await response.json()};
    },saved.publicListingKey);
    assert.equal(publicListing.status,200);assert.equal(publicListing.body.ownerFirstName,firstName);
    assert.equal(JSON.stringify(publicListing.body).includes('Titkosvezetéknév'),false,'A public listing must never reveal the private family name');
    const activation = page.waitForResponse(response => new URL(response.url()).pathname === '/api/me/active' && response.request().method() === 'PUT');
    await interact(page.getByRole('button', {name: 'Ingatlanok felfedezése', exact: true}));
    assert.equal((await activation).status(), 200);
    await page.waitForFunction(expected => location.hash === '#discover' && document.querySelector('#workspace-active-profile .strip-title')?.textContent.includes(expected) && document.getElementById('workspace-refresh-status')?.hidden === true && !document.querySelector('.workspace-candidates-loading'), title);
    assert.deepEqual((await serverState(page)).active, {kind: 'search', id: saved.id});

    await navigate(page, interact, 'credits', viewport);
    await page.locator('.credit-hero').waitFor();
    assert.match(await page.locator('#app').innerText(), /A tesztkreditek ingyenesek/);
    assert.equal(await page.getByRole('button', {name: 'Kreditet vásárolok', exact: true}).count(), 0);
    await interact(page.locator('.packages [data-action="buy"][data-amount="20"]'));
    await page.getByRole('heading', {name: 'Tesztkreditek feltöltése', exact: true}).waitFor();
    const topup = page.waitForResponse(response => new URL(response.url()).pathname === '/api/credits/demo-topup' && response.request().method() === 'POST');
    await interact(page.locator('[data-action="confirm-test-credits"][data-amount="20"]'));
    const credited = await topup;
    assert.equal(credited.status(), 200);
    assert.equal((await credited.json()).credits, 20);
    await page.waitForFunction(() => !document.querySelector('#modal-root .modal') && /20\s*tesztkredit/.test(document.querySelector('.credit-hero h2')?.textContent || ''));
    const funded = await serverState(page);
    assert.equal(funded.credits, 20);
    assert.ok(funded.ledger.some(entry => entry.amount === 20 && /Tesztkredit-feltöltés/.test(entry.description)));
    assert.deepEqual(paymentRequests, [], 'Test credits must never invoke a real payment checkout');
    assert.equal(new URL(page.url()).origin, origin);

    await page.reload({waitUntil: 'domcontentloaded'});
    await page.locator('.credit-hero').waitFor();
    const reloaded = await serverState(page);
    assert.equal(reloaded.user.id, fresh.user.id);
    assert.equal(reloaded.credits, 20);
    assert.equal(reloaded.searches.find(item => item.id === saved.id)?.title, title);

    await navigate(page, interact, 'settings', viewport);
    await page.locator('#profile-form').waitFor();
    assert.equal(await page.locator('input[name="baseUrl"]').count(), 0);
    const publicPreview=page.waitForResponse(response => new URL(response.url()).pathname === '/api/public/landing');
    await interact(page.getByRole('button', {name: 'Kijelentkezés', exact: true}));
    await page.locator('.landing-header').waitFor();
    assert.equal(new URL(page.url()).hash,'#landing');
    assert.equal(await serverState(page), null);
    assert.equal(await page.evaluate(()=>localStorage.getItem('otthonra.api')),null,'Logout removes the saved authenticated session');
    assert.equal(await page.locator('.sidebar,#hosted-auth-form').count(), 0);
    const publicResponse=await publicPreview;assert.equal(publicResponse.status(),200);assert.equal(publicResponse.request().headers().authorization,undefined,'The post-logout preview must be anonymous');
    assert.doesNotMatch(await page.locator('#app').innerText(), /Demó munkatér|Vissza a demóhoz/);
    await interact(page.locator('.landing-header [data-mode="login"]'));await page.locator('#hosted-auth-form').waitFor();

    await page.locator('#f-email').fill(email);
    await page.locator('#f-password').fill(password);
    const login = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/login' && response.request().method() === 'POST');
    await interact(page.locator('#hosted-auth-form button[type="submit"]'));
    assert.equal((await login).status(), 200);
    await page.waitForFunction(expected => document.querySelector('.strip-title')?.textContent.includes(expected), title);
    const signedIn = await serverState(page);
    assert.equal(signedIn.user.id, fresh.user.id);
    assert.equal(signedIn.credits, 20);
    assert.equal(signedIn.searches.find(item => item.id === saved.id)?.title, title);
    assert.deepEqual(signedIn.active, {kind: 'search', id: saved.id});
    assert.deepEqual(errors, [], 'The hosted flow must not produce unhandled browser errors');
    console.log(`Hosted browser ${viewport.name} ${viewport.width}x${viewport.height}: real registration, MySQL search, activation, free test credits, reload persistence and logout to anonymous landing and login passed.`);
    const ownerToken = await page.evaluate(() => JSON.parse(localStorage.getItem('otthonra.api') || 'null')?.token);
    assert.ok(typeof ownerToken === 'string' && ownerToken.length > 0, 'The verified login provides a private gallery-fixture session');
    return ownerToken;
  } catch (error) {
    await mkdir(screenshots, {recursive: true});
    await page.screenshot({path: resolve(screenshots, `hosted-${viewport.name}-failure.png`), fullPage: true}).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

async function publicGalleryFixture(ownerToken) {
  const base = new URL(origin);
  assert.ok(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname), 'Gallery fixtures require the disposable loopback API');
  assert.ok(typeof ownerToken === 'string' && ownerToken.length > 0, 'Gallery fixtures reuse an already verified hosted login');
  const request = async (path, {method = 'GET', body, token, status = 200} = {}) => {
    const response = await fetch(origin + path, {method, redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: {...(body ? {'Content-Type': 'application/json'} : {}), ...(token ? {Authorization: `Bearer ${token}`} : {})},
      ...(body ? {body: JSON.stringify(body)} : {})});
    assert.equal(response.status, status, `${method} ${path} gallery fixture HTTP status`);
    return response.status === 204 ? null : response.json();
  };
  const health = await request('/api/health');
  assert.equal(health.status, 'ready');assert.equal(health.deployment, 'test');assert.equal(health.testCreditsEnabled, true);
  const images = Array.from({length: 7}, (_, index) => `https://photos.example.test/hosted-gallery/${index + 1}.jpg`);
  const property = await request('/api/properties', {method: 'POST', token: ownerToken, status: 201,
    body: withTestAddress('/properties', 'POST', {title: 'Valódi HTML galériapróba', type: 'Lakás', city: 'Debrecen', locationId: 'city:Debrecen',
      price: 65000000, area: 73, rooms: 3, wholeRooms: 3, halfRooms: 0, condition: 'Jó', floor: 2, buildingFloors: 4,
      hideStreet: true, hideHouseNumber: true, description: 'Kizárólag az eldobható CI-környezet képgaléria-próbája.', images})});
  assert.match(property.publicListingKey, /^property-[a-f0-9]{64}$/);
  return {href: origin + '/ingatlan/' + property.publicListingKey, images,
    cleanup: () => request('/api/properties/' + property.id, {method: 'DELETE', token: ownerToken, status: 204})};
}

async function verifyPublicGallery(browser, viewport, fixture) {
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQr7f/DwADewHd7G6LTwAAAABJRU5ErkJggg==', 'base64');
  for (const javaScriptEnabled of [false, true]) {
    const context = await browser.newContext({viewport: {width: viewport.width, height: viewport.height}, hasTouch: viewport.touch, javaScriptEnabled, reducedMotion: 'reduce'});
    await context.route('https://photos.example.test/**', route => route.fulfill({contentType: 'image/png', body: pixel}));
    await context.route('https://fonts.googleapis.com/**', route => route.abort());await context.route('https://fonts.gstatic.com/**', route => route.abort());
    if (javaScriptEnabled) await context.route(`${origin}/runtime-config.js`, route => route.fulfill({contentType: 'text/javascript', body: 'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
    const page = await context.newPage();page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(30000);
    try {
      assert.equal((await page.goto(fixture.href, {waitUntil: 'domcontentloaded'})).status(), 200);
      for (let visit = 0; visit < (javaScriptEnabled ? 2 : 1); visit++) {
        if (visit) await page.reload({waitUntil: 'domcontentloaded'});
        const collage = page.locator('#public-listing .property-photo-collage');
        await collage.locator(javaScriptEnabled ? 'button[data-action="photo-gallery-open"]' : 'a.property-photo-tile').first().waitFor();
        assert.equal(await collage.locator('.property-photo-tile').count(), 5);assert.equal(await collage.locator('.property-photo-more').innerText(), '+2');
        const geometry = await collage.evaluateAll(nodes => {const element = nodes[0], rect = element.getBoundingClientRect();return {grid: getComputedStyle(element).display,
          width: rect.width, height: rect.height, right: rect.right, viewport: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth,
          stylesheet: [...document.styleSheets].some(sheet => sheet.href?.endsWith('/property-photo-gallery.css'))};});
        assert.equal(geometry.grid, 'grid');assert.ok(geometry.stylesheet, 'The real server document loads the gallery stylesheet');
        assert.ok(geometry.height >= 190 && geometry.height <= 420 && geometry.right <= geometry.viewport + 1 && !geometry.overflow, 'The real clean-page collage is bounded by the viewport');
        if (javaScriptEnabled) {
          const interact = locator => viewport.touch ? locator.tap() : locator.click();
          await interact(collage.locator('.property-photo-tile').first());const dialog = page.locator('.property-photo-lightbox[open]');await dialog.waitFor();
          await page.waitForFunction(() => {const image = document.querySelector('.property-photo-lightbox-canvas>img');return image?.complete && image.naturalWidth > 0;});
          assert.equal(await dialog.locator('.property-photo-lightbox-canvas>img').getAttribute('src'), fixture.images[0]);
          const lightbox = await dialog.evaluateAll(nodes => {const element = nodes[0], rect = element.getBoundingClientRect(), image = element.querySelector('.property-photo-lightbox-canvas>img'), style = getComputedStyle(element);return {
            left: rect.left, top: rect.top, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight,
            position: style.position, background: style.backgroundColor, fit: getComputedStyle(image).objectFit};});
          assert.equal(lightbox.position, 'fixed');assert.equal(lightbox.fit, 'contain');assert.ok(Math.abs(lightbox.left) <= 1 && Math.abs(lightbox.top) <= 1);
          assert.ok(Math.abs(lightbox.width - lightbox.viewportWidth) <= 1 && Math.abs(lightbox.height - lightbox.viewportHeight) <= 1, 'The real clean-page lightbox fills the viewport');
          assert.ok((lightbox.background.match(/[\d.]+/g) || []).slice(0, 3).map(Number).every(channel => channel < 50), 'The lightbox has its dark application styling');
          await interact(dialog.locator('.property-photo-lightbox-next'));assert.equal(await dialog.locator('.property-photo-lightbox-status').innerText(), '2 / 7');
          assert.equal(await dialog.locator('.property-photo-lightbox-canvas>img').getAttribute('src'), fixture.images[1]);
          await interact(dialog.locator('.property-photo-lightbox-close'));await dialog.waitFor({state: 'detached'});
        }
      }
      console.log(`Hosted public gallery ${viewport.name}, JavaScript ${javaScriptEnabled ? 'enabled' : 'disabled'}: real clean HTML/styles, bounded collage${javaScriptEnabled ? ', refresh and styled lightbox' : ''} passed.`);
    } catch (error) {
      await mkdir(screenshots, {recursive: true});await page.screenshot({path: resolve(screenshots, `hosted-gallery-${viewport.name}-${javaScriptEnabled ? 'hydrated' : 'ssr'}-failure.png`), fullPage: true}).catch(() => {});throw error;
    } finally {await context.close();}
  }
}

const browser = await chromium.launch({headless: true});
let failures = 0;
try {
  let galleryOwnerToken;
  for (const viewport of viewports) {
    try { galleryOwnerToken = await verifyViewport(browser, viewport); }
    catch (error) { failures++; console.error(`Hosted browser ${viewport.name} failed: ${error.stack || error}`); }
  }
  const gallery = await publicGalleryFixture(galleryOwnerToken);
  try {for (const viewport of viewports) await verifyPublicGallery(browser, viewport, gallery);}
  finally {await gallery.cleanup();}
} finally { await browser.close(); }
if (failures) process.exitCode = 1;
