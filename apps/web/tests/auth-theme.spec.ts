import { checkPhoneInput } from "./phone-input";
import {test,expect,type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const base=process.env.NEIROOT_TEST_BASE_URL ?? 'https://localhost:8443';
const password='SyntheticThemeCheck!42';
async function logout(page:Page){
 const session=await (await page.request.get(base+'/api/v2/session')).json();
 const response=await page.request.post(base+'/api/auth/logout',{headers:{Origin:base,'X-CSRF-Token':session.csrfToken}});
 expect(response.status()).toBe(204);
}
test('Auth theme: immediate phone prefix and numeric email on login',async({page})=>{
 await page.goto(base+'/api/auth/login');
 const login=page.locator('#username');
 await checkPhoneInput(login);
 await login.clear();
 for(const digit of '0123456789'){
  await login.pressSequentially(digit);
  await expect(login).toBeFocused();
  await expect(login).toHaveValue('+7 ('+digit);
  await login.press('Backspace');
  await expect(login).toHaveValue('');
 }
 for(const prefix of ['7','8','+7']){
  await login.pressSequentially(prefix+'9181234567');
  await expect(login).toHaveValue('+7 (918) 123-45-67');
  await login.clear();
 }
 for(const address of ['0test@example.test','7@example.test','89181234567@example.test']){
  await login.pressSequentially(address);
  await expect(login).toHaveValue(address);
  await login.clear();
 }
 await login.pressSequentially('9181234567');
 await expect(login).toHaveValue('+7 (918) 123-45-67');
 await page.locator('#password').focus();
 await expect(login).toHaveValue('+7 (918) 123-45-67');
 await login.press('End');
 for(let i=0;i<10;i++) await login.press('Backspace');
 await expect(login).toHaveValue('');
 await login.pressSequentially('9181234567@example.test');
 await expect(login).toHaveValue('9181234567@example.test');
});
test('Auth theme: two steps, real registration and phone/email login',async({page})=>{
 test.setTimeout(90000);
 // Keep the realm-scoped provisioning token outside Playwright traces.
 const config=readFileSync(process.env.NEIROOT_TEST_ENV_FILE ?? '../../.env','utf8');
 const secret=config.match(/^KEYCLOAK_PROVISIONER_SECRET=(.+)$/m)?.[1].trim();
 if(!secret)throw new Error('Test provisioning client configuration is missing');
 const auth=await fetch(base+'/auth/realms/neiroot/protocol/openid-connect/token',{method:'POST',body:new URLSearchParams({grant_type:'client_credentials',client_id:'neiroot-provisioner',client_secret:secret})});
 if(!auth.ok)throw new Error(`Test provisioning authentication failed (${auth.status})`);
 const {access_token:token}=await auth.json() as {access_token:string};
 const email=`theme-${randomUUID()}@example.test`,phone='+7'+Date.now().toString().slice(-10);
 const existingEmail='existing-'+email;
 try {
  await page.emulateMedia({colorScheme:'dark'});
  await page.goto(base);await expect(page.locator('#kc-login')).toBeVisible();
  await expect(page.locator('#kc-header-wrapper')).toHaveCSS('background-image',/neiroot-wordmark\.png\?v=20261029-2/);
  await expect(page.getByText('Ваше рабочее экосистему',{exact:true})).toHaveCount(0);
  await page.getByRole('link',{name:'Зарегистрироваться',exact:true}).click();
  await expect(page.locator('#lastName')).toBeVisible();await expect(page.locator('#username')).toBeHidden();
  await page.getByRole('button',{name:'Далее',exact:true}).click();await expect(page.locator('#lastName')).toBeFocused();
  await page.locator('#lastName').fill('Тестовая');await page.locator('#firstName').fill('Регистрация');
  await page.locator('#middle_name').fill('Проверка');
  await page.screenshot({path:'test-results/registration-step1-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Далее',exact:true}).click();await expect(page.locator('#username')).toBeFocused();
  await page.locator('#username').fill('123');await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);await page.locator('#password-confirm').fill(password);
  await page.getByRole('button',{name:'Назад',exact:true}).click();await expect(page.locator('#middle_name')).toHaveValue('Проверка');
  await page.getByRole('button',{name:'Далее',exact:true}).click();await expect(page.locator('#email')).toHaveValue(email);
  await page.getByRole('button',{name:'Зарегистрироваться',exact:true}).click();await expect(page.locator('#input-error-username')).toBeVisible();
  await expect(page.locator('#username')).toHaveAttribute('autocomplete','tel');
  await expect(page.locator('#email')).toHaveValue(email);
  await page.locator('#username').fill(phone);await page.locator('#password').fill(password);await page.locator('#password-confirm').fill(password);
  await expect(page.locator('#username')).toHaveValue(/\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}/);
  await page.screenshot({path:'test-results/registration-step2-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Зарегистрироваться',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();
  const session=await (await page.request.get(base+'/api/v2/session')).json();
  expect(session).toMatchObject({
   fullName:'Тестовая Регистрация Проверка',firstName:'Регистрация',lastName:'Тестовая',authenticated:true,
  });
  await logout(page);
  for(const username of [phone,email]) {
   await page.goto(base);await expect(page.locator('#kc-login')).toBeVisible();
   const parallel=await page.context().newPage();
   try {
    await parallel.goto(base);await expect(parallel.locator('#kc-login')).toBeVisible();
    await page.locator('#username').fill(username);await page.locator('#password').fill(password);await page.locator('#kc-login').click();
    await expect(page.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();await logout(page);
   } finally {await parallel.close()}
  }
  // Expire both browser bindings in this isolated context and advance only the page clock.
  // The old form cannot succeed. One click must complete a new flow with the existing inputs.
  const idle = await page.context().newPage();
  try {
   await idle.clock.install();
   await idle.goto(base);
   await idle.locator('#username').fill(email);
   await idle.locator('#password').fill(password);
   await idle.context().clearCookies({name:/^(AUTH_SESSION_ID|__Host-neiroot-flow-)/});
   await idle.clock.fastForward('02:00:00');
   await expect(idle.getByRole('alert')).toHaveCount(0);
   await expect(idle.locator('#username')).toHaveValue(email);
   let submissions=0;
   idle.on('request',r=>{
    if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/login-actions/authenticate'))submissions++;
   });
   await idle.locator('#kc-login').click();
   await expect(idle.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();
   expect(submissions).toBe(1);
   expect((await (await idle.request.get(base+'/api/v2/session')).json()).authenticated).toBe(true);
   // Shorten only this synthetic session. A read or a rejected update must
   // leave its deadline intact. Activity in another tab must extend both.
   const cookie=(await idle.context().cookies(base)).find(c=>c.name==='__Host-neiroot')!;
   const hash=createHash('sha256').update(cookie.value).digest('hex');
   const compose=JSON.parse(process.env.NEIROOT_TEST_COMPOSE_ARGS ?? '["compose"]') as string[];
   const setExpiry=(seconds:number)=>execFileSync('docker',[...compose,'exec','-T','postgres','psql','-U','postgres','-d','bff','-v','ON_ERROR_STOP=1'],
    {cwd:'../..',input:`UPDATE sessions SET expires_at=now()+interval '${seconds} seconds' WHERE id_hash='${hash}';`});
   const path=base+'/api/v2/session';
   const remaining='x-neiroot-session-remaining-ms';
   const csrf=(await (await idle.request.get(path)).json()).csrfToken;
   const headers={Origin:base,'X-CSRF-Token':csrf,'X-Neiroot-Activity-Age-Ms':'0'};
   setExpiry(3600);
   expect((await idle.request.post(path,{headers:{...headers,'X-CSRF-Token':'invalid'}})).status()).toBe(403);
   expect((await idle.request.post(path,{headers:{...headers,Origin:'https://invalid.example'}})).status()).toBe(403);
   expect((await idle.request.post(path,{headers:{...headers,'X-Neiroot-Activity-Age-Ms':'-1'}})).status()).toBe(400);
   expect(Number((await idle.request.get(path)).headers()[remaining])).toBeLessThanOrEqual(3600000);
   await idle.reload();
   await expect(idle.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();
   const active=await idle.context().newPage();
   try {
    await active.goto(base);
    await expect(active.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();
    const renewed=active.waitForResponse(r=>r.url()===path && r.request().method()==='POST');
    const synced=idle.waitForResponse(r=>r.url()===path && r.request().method()==='GET' && Number(r.headers()[remaining])>7*3600000);
    await active.keyboard.press('Tab');
    const response=await renewed;
    expect(response.status()).toBe(204);
    expect(Number(response.headers()[remaining])).toBeLessThanOrEqual(8*3600000);
    await synced;
   } finally {await active.close()}
   await idle.clock.fastForward('07:59:00');
   await expect(idle.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();
   setExpiry(-1);
   expect((await idle.request.post(path,{headers})).status()).toBe(401);
   await idle.clock.fastForward('00:02:00');
   const repeat=idle.getByRole('heading',{name:'Повторите вход'});
   await expect(repeat).toBeVisible();
   await expect(idle.getByRole('heading',{name:'Назовите личную экосистему'})).toHaveCount(0);
   const card=await idle.locator('[data-slot="card"]').boundingBox();
   if (!card) throw new Error('Missing repeat login card');
   await idle.screenshot({path:test.info().outputPath('repeat-login.png'),
    clip:{x:card.x-16,y:card.y-16,width:card.width+32,height:card.height+32}});
   expect((await idle.request.get(base+'/api/v2/me/ecosystem')).status()).toBe(401);
   await idle.setViewportSize({width:390,height:844});
   await idle.evaluate(()=>localStorage.setItem('neiroot-theme','dark'));
   await idle.reload();
   await expect(repeat).toBeVisible();
   expect(await idle.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await idle.screenshot({path:test.info().outputPath('repeat-login-mobile.png')});
   // Simulate expiry of the identity provider's eight-hour session as well.
   await idle.context().clearCookies({name:/^KEYCLOAK_(IDENTITY|SESSION)/});
   await idle.getByRole('link',{name:'Войти снова'}).press('Enter');
   await expect(idle.locator('#username')).toBeVisible();
   await idle.locator('#username').fill(phone);
   await idle.locator('#password').fill(password);
   await idle.locator('#password').press('Enter');
   await expect(idle.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();
   expect(submissions).toBe(2);
   // A still-active SSO in another tab must not be silently signed out.
   await idle.context().clearCookies({name:'__Host-neiroot'});
   await idle.reload();
   await idle.getByRole('link',{name:'Войти снова'}).click();
   await expect(idle.locator('#kc-attempted-username')).toBeVisible();
   await expect(idle.getByRole('link',{name:'Другой телефон или email'})).toBeVisible();
   await idle.locator('#password').fill(password);
   await idle.locator('#kc-login').click();
   await expect(idle.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();
   expect(submissions).toBe(3);
   await idle.context().clearCookies({name:'__Host-neiroot'});
   await idle.reload();
   await idle.getByRole('link',{name:'Войти снова'}).click();
   await idle.getByRole('link',{name:'Другой телефон или email'}).click();
   await expect(idle.locator('#username')).toBeEditable();
   await idle.context().clearCookies({name:/^__Host-neiroot-flow-/});
   await idle.clock.fastForward('00:11:00');
   await idle.locator('#username').fill(email);
   await idle.locator('#password').fill(password);
   await idle.locator('#kc-login').click();
   await expect(idle.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();
   expect(submissions).toBe(4);
   await logout(idle);
   await idle.goto(base);
   await expect(idle.locator('#kc-login')).toBeVisible();
  } finally {await idle.close()}
  // Legacy single-name accounts supply the names required by the current realm.
  const created=await fetch(base+'/auth/admin/realms/neiroot/users',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({username:phone+'1',email:existingEmail,enabled:true,attributes:{full_name:['Тестовый Сотрудник']},credentials:[{type:'password',value:password,temporary:false}]})});
  expect(created.status).toBe(201);
  await page.goto(base);await page.locator('#username').fill(existingEmail);await page.locator('#password').fill(password);await page.locator('#kc-login').click();
  await expect(page.getByRole('heading',{name:'Обновление информации учетной записи'})).toBeVisible();
  await page.locator('#lastName').fill('Тестовый');await page.locator('#firstName').fill('Сотрудник');
  await page.getByRole('button',{name:'Подтвердить',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Назовите личную экосистему'})).toBeVisible();await logout(page);
 } finally {
  const headers={Authorization:`Bearer ${token}`};
  for(const cleanupEmail of [email,existingEmail]) {
  const response=await fetch(base+'/auth/admin/realms/neiroot/users?exact=true&email='+encodeURIComponent(cleanupEmail),{headers});
  if(!response.ok)throw new Error('Test account lookup failed');
  const users=await response.json() as {id:string}[];
  for(const user of users){
   expect(user.id).toMatch(/^[a-f0-9-]{36}$/);
   const compose=JSON.parse(process.env.NEIROOT_TEST_COMPOSE_ARGS ?? '["compose"]') as string[];
   execFileSync('docker',[...compose,'exec','-T','postgres','psql','-U','postgres','-d','core','-v','ON_ERROR_STOP=1'],{cwd:'../..',input:`BEGIN;DELETE FROM settings.account_navigation_orders WHERE subject='${user.id}';DELETE FROM ecosystem.personal_ecosystems WHERE subject='${user.id}';COMMIT;`});
   const removed=await fetch(base+'/auth/admin/realms/neiroot/users/'+user.id,{method:'DELETE',headers});if(!removed.ok)throw new Error('Test account cleanup failed');}
  }
 }
});
for (const width of [1280,390]) {
 test(`Registration shares the login design in both themes at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900});
  await page.goto(base);
  await page.getByRole('link',{name:'Зарегистрироваться',exact:true}).click();
  const form=page.locator('#kc-register-form');
  await expect(page.locator('#kc-header-wrapper')).toBeVisible();
  await expect(page.locator('.neiroot-brand')).toHaveCount(0);
  await expect(page.locator('.pf-v5-c-login__main')).toHaveCSS('padding','16px');
  await expect(page.locator('.pf-v5-c-login__container')).toHaveCSS('max-width','384px');
  await expect(form).toHaveCSS('gap','20px');
  await page.getByRole('button',{name:'Далее',exact:true}).click();
  await expect(page.locator('#lastName')).toBeFocused();
  await page.locator('#lastName').fill('Тестовая');
  await page.locator('#lastName').press('Tab');
  await expect(page.locator('#firstName')).toBeFocused();
  await page.locator('#firstName').fill('Регистрация');
  for (const dark of [false,true]) {
   if(dark) await page.getByRole('button',{name:'Включить тёмную тему'}).click();
   await expect(page.locator('body')).toHaveCSS('background-color',dark?'rgb(17, 21, 18)':'rgb(246, 247, 248)');
   const field=page.locator('#lastName').locator('..');
   await expect(field).toHaveCSS('height','40px');
   await expect(page.locator('#lastName')).toHaveCSS('font-size',width<768?'16px':'14px');
   await page.screenshot({path:`test-results/registration-${width}-${dark?'dark':'light'}-step1.png`,fullPage:true});
   await page.locator('#firstName').press('Enter');
   await expect(page.locator('#username')).toBeFocused();
   await expect(page.locator('#lastName')).toBeHidden();
   const back=page.getByRole('button',{name:'Назад',exact:true});
   const submit=page.getByRole('button',{name:'Зарегистрироваться',exact:true});
   const backBox=(await back.boundingBox())!,submitBox=(await submit.boundingBox())!;
   expect(backBox.y).toBe(submitBox.y);
   await expect(submit).toHaveCSS('height','40px');
   await page.locator('#password').fill('SyntheticThemeCheck!42');
   await page.locator('#password-show-password').click();
   await expect(page.locator('#password')).toHaveAttribute('type','text');
   await page.screenshot({path:`test-results/registration-${width}-${dark?'dark':'light'}-step2.png`,fullPage:true});
   await page.locator('#password-show-password').click();
   await expect(page.locator('#password')).toHaveAttribute('type','password');
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await back.click();
   await expect(page.locator('#lastName')).toHaveValue('Тестовая');
  }
  await page.getByRole('button',{name:'Включить светлую тему'}).click();
  await page.getByRole('button',{name:'Язык',exact:true}).press('Space');
  const list=page.getByRole('listbox',{name:'Язык',exact:true});
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button',{name:'Язык',exact:true})).toBeFocused();
 });
}

test('Auth theme: narrow screen, Base Nova fields, language and back to login',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.emulateMedia({colorScheme:'dark'});
 await page.goto(base);await page.getByRole('link',{name:'Зарегистрироваться',exact:true}).click();
 await expect(page.locator('#lastName')).toBeVisible();
 await expect(page.locator('#lastName').locator('..')).toHaveCSS('background-color','rgb(255, 255, 255)');
 expect(await page.locator('.pf-v5-c-login__main').evaluate(e=>e.getBoundingClientRect().width)).toBeGreaterThan(300);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 const title=await page.locator('#kc-page-title').boundingBox(),lang=await page.getByRole('button',{name:'Язык',exact:true}).boundingBox();expect(lang!.y+lang!.height).toBeLessThan(title!.y);
 await page.locator('#lastName').fill('Тест');await page.locator('#firstName').fill('Безотчества');
 await page.locator('#firstName').press('Enter');await expect(page.locator('#username')).toBeVisible();
 await expect(page.locator('#username')).toHaveValue('+7');
 expect(await page.locator('#username').evaluate(e=>getComputedStyle(e).height)).toBe('38px');
 expect(await page.getByRole('button',{name:'Зарегистрироваться',exact:true}).evaluate(e=>getComputedStyle(e).backgroundColor)).toBe('rgb(47, 125, 74)');
 await page.locator('#username').fill('+79990000000');await expect(page.locator('#username')).toHaveValue('+7 (999) 000-00-00');
 await page.locator('#username').press('Backspace');await expect(page.locator('#username')).toHaveValue('+7 (999) 000-00-0');
 await page.locator('#username').fill('+442079460123');await expect(page.locator('#username')).toHaveValue('+44 20 7946 0123');
 await page.screenshot({path:'test-results/registration-step2-mobile.png',fullPage:true});
 await page.getByRole('link',{name:/Назад к логину/}).click();await expect(page.locator('#kc-login')).toBeVisible();
 await expect(page.locator('#kc-header-wrapper')).toBeVisible();
 await expect(page.locator('#username')).toHaveAttribute('placeholder','+7');
 await page.locator('#username').fill('123@example.test');await page.locator('#password').focus();await expect(page.locator('#username')).toHaveValue('123@example.test');
 await page.locator('#username').clear();
 await page.screenshot({path:'test-results/login-mobile.png',fullPage:true});
 const language=page.getByRole('button',{name:'Язык',exact:true});
 await expect(language).toHaveAccessibleDescription('Русский');
 const initialLanguageBox=await language.boundingBox();
 const initialBrandBox=await page.locator('#kc-header-wrapper').boundingBox();
 expect(initialLanguageBox?.width).toBe(128);
 await language.click();
 await expect(page.getByRole('listbox',{name:'Язык',exact:true}).getByRole('option')).toHaveText(['Английский','Русский']);
 await page.getByRole('option',{name:'Английский',exact:true}).click();
 await expect(page.locator('html')).toHaveAttribute('lang',/^en/);
 await expect(page.locator('#kc-login')).toBeVisible();
 const englishLanguage=page.getByRole('button',{name:'Language',exact:true});
 await expect(englishLanguage).toHaveAccessibleDescription('English');
 const englishLanguageBox=await englishLanguage.boundingBox();
 expect(englishLanguageBox).toEqual(initialLanguageBox);
 expect(await page.locator('#kc-header-wrapper').boundingBox()).toEqual(initialBrandBox);
 await englishLanguage.click();
 await page.getByRole('option',{name:'Russian',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Авторизация',exact:true})).toBeVisible();
 expect(await page.locator('#kc-header-wrapper').boundingBox()).toEqual(initialBrandBox);
});

test('Login logo renders in place without the theme script',async({page})=>{
 await page.setViewportSize({width:390,height:900});
 await page.route('**/js/neiroot.js?*',route=>route.abort());
 await page.goto(base);
 const brand=page.locator('#kc-header-wrapper');
 await expect(brand).toHaveText('NEIROOT');
 await expect(brand).toHaveCSS('height','20px');
 await expect(brand).toHaveCSS('background-image',/neiroot-wordmark\.png/);
 const initialBox=await brand.boundingBox();
 expect(initialBox?.x).toBe(12);
 await page.unroute('**/js/neiroot.js?*');
 await page.reload();
 await expect(page.getByRole('button',{name:'Язык',exact:true})).toBeVisible();
 expect(await brand.boundingBox()).toEqual(initialBox);
});

test('Stale callback shows a recovery page and keeps the JSON error contract',async({page})=>{
 const response=await page.goto(base+'/api/auth/callback?state=invalid');expect(response?.status()).toBe(400);
 await expect(page.getByRole('heading',{name:'Повторите вход'})).toBeVisible();
 await expect(page.getByRole('link',{name:'Войти снова'})).toHaveAttribute('href','/api/auth/login?switchAccount=1');
 expect((await page.request.get(base+'/api/auth/callback?state=invalid',{headers:{Accept:'application/json'}})).status()).toBe(400);
 await page.getByRole('link',{name:'Войти снова'}).click();await expect(page.locator('#kc-login')).toBeVisible();
});

for (const width of [1280,390]) {
 test(`Login uses the Base Nova layout and preserves field errors at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:900});
  await page.goto(base);
  await expect(page.locator('#kc-login')).toBeVisible();
  await expect(page.locator('#username')).toHaveAttribute('autocomplete','username');
  await expect(page.getByRole('heading',{name:'Авторизация',exact:true})).toBeVisible();
  await expect(page.locator('#kc-page-title')).toHaveCSS('text-align','center');
  const header=page.locator('header#kc-header');
  const brand=header.getByText('NEIROOT',{exact:true});
  const language=header.getByRole('button',{name:'Язык',exact:true});
  await expect(header).toHaveCSS('height','56px');
  await expect(header).toHaveCSS('border-bottom-width','1px');
  await expect(brand).toHaveCSS('height','20px');
  await expect(page.locator('.pf-v5-c-login__main .neiroot-brand')).toHaveCount(0);
  await expect(language).toHaveCSS('height','32px');
  const theme=header.locator('.neiroot-theme-toggle');
  await expect(theme).toHaveCSS('height','32px');
  await expect(theme).toHaveAccessibleName('Включить тёмную тему');
  const headerBox=(await header.boundingBox())!, brandBox=(await brand.boundingBox())!, languageBox=(await language.boundingBox())!;
  const themeBox=(await theme.boundingBox())!;
  const inset=width>=768 ? 16 : 12;
  expect(brandBox.x-headerBox.x).toBe(inset);
  expect(headerBox.x+headerBox.width-themeBox.x-themeBox.width).toBe(inset);
  expect(themeBox.x-languageBox.x-languageBox.width).toBe(8);
  expect(themeBox.y).toBe(languageBox.y);
  await page.locator('#username').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(theme).toBeFocused();
  await page.keyboard.press('Space');
  await expect(theme).toHaveAccessibleName('Включить светлую тему');
  await expect(header).toHaveCSS('background-color','rgb(23, 28, 24)');
  await expect(page.locator('#username').locator('..')).not.toHaveCSS('background-color','rgb(255, 255, 255)');
  await page.locator('#kc-login').focus();
  await expect(page.locator('#kc-login')).toHaveCSS('outline-style','none');
  await expect(page.locator('#kc-login')).toHaveCSS('border-color','rgb(101, 183, 126)');
  await expect(page.locator('#kc-login')).toHaveCSS('box-shadow',/\/ 0\.5\) 0px 0px 0px 3px$/);
  await page.getByRole('heading',{name:'Авторизация',exact:true}).click();
  await page.screenshot({path:`test-results/login-base-nova-dark-${width}.png`,fullPage:true});
  await page.goto(base);
  await expect(theme).toHaveAccessibleName('Включить светлую тему');
  await theme.click();
  await expect(header).toHaveCSS('background-color','rgb(255, 255, 255)');
  await theme.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(language).toBeFocused();
  await expect(language).toHaveCSS('outline-color','rgb(47, 125, 74)');
  await expect(language).toHaveCSS('outline-width','2px');
  await expect(language.locator('..')).toHaveCSS('outline-style','none');
  await page.keyboard.press('Space');
  const languageList=page.getByRole('listbox',{name:'Язык',exact:true});
  const currentLanguage=languageList.getByRole('option',{name:'Русский',exact:true});
  await expect(currentLanguage).toBeFocused();
  await expect(currentLanguage).toHaveAttribute('aria-selected','true');
  await expect(currentLanguage).toHaveCSS('background-color','rgb(232, 244, 236)');
  const englishOption=(await languageList.getByRole('option',{name:'Английский',exact:true}).boundingBox())!;
  const russianOption=(await currentLanguage.boundingBox())!;
  expect(russianOption.y-englishOption.y-englishOption.height).toBe(1);
  await expect(language).toHaveCSS('opacity','0');
  const popup=(await languageList.locator('..').boundingBox())!;
  expect(popup.y).toBeGreaterThanOrEqual(0);
  expect(popup.x+popup.width).toBeCloseTo(languageBox.x+languageBox.width,0);
  await page.screenshot({path:`test-results/login-language-${width}.png`,fullPage:true});
  await page.keyboard.press('ArrowUp');
  await expect(languageList.getByRole('option',{name:'Английский',exact:true})).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(languageList).toBeHidden();
  await expect(language).toBeFocused();
  await expect(language).toHaveCSS('opacity','1');
  await expect(page.locator('.pf-v5-c-login__main')).toHaveCSS('border-radius','12px');
  await expect(page.locator('.pf-v5-c-login__main')).toHaveCSS('padding','16px');
  await expect(page.locator('.pf-v5-c-login__container')).toHaveCSS('max-width','384px');
  await expect(page.locator('#kc-login')).toHaveCSS('height','40px');
  await expect(page.locator('#kc-login')).toHaveCSS('background-color','rgb(47, 125, 74)');
  await page.locator('#kc-login').focus();
  await expect(page.locator('#kc-login')).toHaveCSS('outline-style','none');
  await expect(page.locator('#kc-login')).toHaveCSS('border-color','rgb(47, 125, 74)');
  await expect(page.locator('#kc-login')).toHaveCSS('box-shadow',/\/ 0\.5\) 0px 0px 0px 3px$/);
  await expect(page.locator('#username').locator('..')).toHaveCSS('height','40px');
  await expect(page.locator('#username')).toHaveCSS('font-size',width>=768 ? '14px' : '16px');
  await expect(page.locator('#username')).toHaveCSS('padding-inline-start','12px');
  await expect(page.locator('#password').locator('xpath=ancestor::div[contains(@class,"pf-v5-c-input-group")][last()]')).toHaveCSS('height','40px');
  await expect(page.locator('#kc-form-login')).toHaveCSS('gap','20px');
  const usernameBox=(await page.locator('#username').locator('..').boundingBox())!;
  const buttonBox=(await page.locator('#kc-login').boundingBox())!;
  expect(buttonBox.x).toBe(usernameBox.x);
  expect(buttonBox.width).toBe(usernameBox.width);
  const usernameLabel=(await page.locator('label[for="username"]').boundingBox())!;
  const passwordLabel=(await page.locator('label[for="password"]').boundingBox())!;
  const passwordBox=(await page.locator('#kc-form-login .pf-v5-c-input-group').boundingBox())!;
  expect(usernameBox.y-usernameLabel.y-usernameLabel.height).toBe(8);
  expect(passwordBox.y-passwordLabel.y-passwordLabel.height).toBe(8);
  expect(passwordLabel.y-usernameBox.y-usernameBox.height).toBe(20);
  expect(buttonBox.y-passwordBox.y-passwordBox.height).toBe(20);
  expect(await page.locator('#username').evaluate(async input=>{
   const fonts=await document.fonts.load('400 14px "Onest Variable"','Телефон Email');
   return getComputedStyle(input).fontFamily.startsWith('"Onest Variable"') && fonts.every(font=>font.status==='loaded') && fonts.length>=2;
  })).toBe(true);
  await page.locator('#username').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#password')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button',{name:'Показать пароль'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#password')).toHaveAttribute('type','text');
  await page.keyboard.press('Enter');
  await expect(page.locator('#password')).toHaveAttribute('type','password');
  await page.getByRole('heading',{name:'Авторизация',exact:true}).click();
  await page.screenshot({path:`test-results/login-base-nova-${width}.png`,fullPage:true});
  expect((await page.locator('#input-error-container-username').boundingBox())!.height).toBe(0);
  await page.locator('#username').fill(`missing-${randomUUID()}@example.test`);
  await page.locator('#password').fill('IncorrectSyntheticPassword!42');
  await page.locator('#kc-login').click();
  const error=page.locator('#input-error-username');
  await expect(error).toContainText('Неверный телефон, email или пароль.');
  await expect(page.locator('#kc-header-wrapper')).toBeVisible();
  const control=page.locator('#username').locator('..');
  await expect(control).toHaveCSS('outline-style','none');
  await expect(control).toHaveCSS('border-color','rgb(180, 35, 24)');
  await expect(control).toHaveCSS('box-shadow',/\/ 0\.2\) 0px 0px 0px 3px$/);
  await expect(control).toHaveCSS('background-color','rgb(255, 255, 255)');
  await expect(error.locator('.kc-feedback-text')).toHaveCSS('color','rgb(180, 35, 24)');
  const icon=await error.evaluate(e=>({width:getComputedStyle(e,'::before').width,mask:getComputedStyle(e,'::before').maskImage,gap:getComputedStyle(e).gap}));
  expect(icon.width).toBe('16px');expect(icon.mask).toContain('data:image/svg+xml');expect(icon.gap).toBe('8px');
  const passwordControl = page.locator('.pf-v5-c-input-group:has(#password)');
  await expect(passwordControl).toHaveCSS('border-color','rgb(180, 35, 24)');
  await expect(page.locator('#input-error-container-username')).toBeEmpty();
  await expect(page.locator('#input-error-container-password [role="alert"]')).toHaveCount(1);
  const fieldBox=(await passwordControl.boundingBox())!,errorBox=(await error.boundingBox())!;
  expect(errorBox.y-fieldBox.y-fieldBox.height).toBe(8);
  await expect(page.locator('#neiroot-login-error')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`test-results/login-reference-error-${width}.png`,fullPage:true});
  await page.getByRole('button',{name:'Включить тёмную тему'}).click();
  await expect(error.locator('.kc-feedback-text')).toHaveCSS('color','rgb(240, 113, 103)');
  await expect(control).toHaveCSS('outline-style','none');
  expect(await control.evaluate(e=>getComputedStyle(e).boxShadow)).toContain('0px 0px 0px 3px');
  await expect(page.locator('#username')).toHaveValue(/missing-.*@example.test/);
  await page.screenshot({path:`test-results/login-base-nova-dark-error-${width}.png`,fullPage:true});
 });
}

for (const width of [1280, 390]) {
 test(`Expired Keycloak form uses the shared alert appearance at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width,height:900});
  await page.goto(base);
  await expect(page.locator('#kc-login')).toBeVisible();
  // Leave the restart cookie in place to exercise Keycloak's own loginTimeout response.
  await page.context().clearCookies({name:'AUTH_SESSION_ID'});
  await page.locator('#username').fill('timeout@example.test');
  await page.locator('#password').fill('synthetic');
  await page.locator('#kc-login').click();
  const alert=page.getByRole('alert');
  await expect(alert).toHaveText('Время ожидания истекло. Войдите снова.');
  await expect(alert).toHaveCSS('border','1px solid rgb(225, 229, 233)');
  await expect(alert).toHaveCSS('border-radius','10px');
  await expect(alert).toHaveCSS('padding','8px 10px');
  await expect(alert).toHaveCSS('background-color','rgb(255, 255, 255)');
  await expect(alert.locator('.kc-feedback-text')).toHaveCSS('font-weight','400');
  await expect(alert.locator('.pf-v5-c-alert__icon')).toHaveCSS('mask-image',/triangle-alert\.svg/);
  await expect(page.locator('#username')).toBeFocused();
  const card=page.locator('.pf-v5-c-login__main');
  await card.screenshot({path:testInfo.outputPath('timeout-light.png')});
  await page.locator('.neiroot-theme-toggle').click();
  await expect(alert).toHaveCSS('background-color','rgb(23, 28, 24)');
  await expect(alert).toHaveCSS('color','rgb(240, 113, 103)');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await card.screenshot({path:testInfo.outputPath('timeout-dark.png')});
 });
}

test('An old login renews silently and a failed renewal never posts the old form',async({page})=>{
 await page.clock.install();
 await page.goto(base);
 await expect(page.locator('#kc-login')).toBeVisible();
 await expect(page.getByRole('alert')).toHaveCount(0);
 await page.clock.fastForward('00:11:00');
 await expect(page.getByRole('alert')).toHaveCount(0);
 let posts=0;
 page.on('request',request=>{if(request.method()==='POST')posts++});
 await page.route('**/api/auth/login?switchAccount=1',route=>route.fulfill({status:503,body:'Unavailable'}),{times:1});
 await page.locator('#username').fill('retry@example.test');
 await page.locator('#password').fill('synthetic');
 await page.locator('#password').press('Enter');
 await expect(page.getByRole('alert')).toContainText('Не удалось обновить форму входа');
 expect(posts).toBe(0);
 await expect(page.locator('#kc-login')).toBeEnabled();
 await page.locator('#kc-login').click();
 await expect(page.locator('#input-error-username')).toBeVisible();
 expect(posts).toBe(1);
});

test('Changing language keeps the deadline and an invitation keeps its own sign-in flow',async({page})=>{
 await page.clock.install();
 await page.goto(base);
 await page.getByRole('button',{name:'Язык',exact:true}).click();
 await page.getByRole('option',{name:'Английский',exact:true}).click();
 await expect(page.locator('html')).toHaveAttribute('lang',/^en/);
 await page.clock.fastForward('00:11:00');
 await page.route('**/api/auth/login?switchAccount=1',route=>route.abort(),{times:1});
 await page.locator('#username').fill('retry@example.test');
 await page.locator('#password').fill('synthetic');
 await page.locator('#kc-login').click();
 await expect(page.getByRole('alert')).toContainText('Could not refresh');
 await page.goto(base+'/api/auth/login?returnTo=/invite&switchAccount=1');
 await expect(page.locator('#kc-login')).toBeVisible();
 expect(new URL(page.url()).searchParams.has('neiroot_login_until')).toBe(false);
 await page.clock.fastForward('00:11:00');
 await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Auth theme: international phone during registration', async ({page}) => {
 await page.goto(base+'/api/auth/login');
 await page.getByRole('link',{name:'Зарегистрироваться',exact:true}).click();
 await page.locator('#lastName').fill('Тест');
 await page.locator('#firstName').fill('Иван');
 await page.getByRole('button',{name:'Далее',exact:true}).click();
 const phone=page.locator('#username');
 await expect(phone).toHaveValue('+7');
 await phone.press('End');
 await phone.pressSequentially('+49');
 await expect(phone).toHaveValue('+49');
 await checkPhoneInput(phone);
});

test('Credential error clears on editing either field and returns after another rejection', async ({page}) => {
 const username = page.locator('#username');
 const password = page.locator('#password');
 const error = page.locator('#input-error-username');
 await page.goto(base+'/api/auth/login');
 await username.fill(`missing-${randomUUID()}@example.test`);
 for (const field of [password, username]) {
  await password.fill('IncorrectSyntheticPassword!42');
  await page.locator('#kc-login').click();
  await expect(error).toContainText('Неверный телефон, email или пароль.');
  for (const input of [username, password]) {
   await expect(input).toHaveAttribute('aria-invalid','true');
   await expect(input).toHaveAttribute('aria-describedby',/input-error-username/);
  }
  await field.focus();
  await expect(error).toBeVisible();
  await field.press('x');
  await expect(error).toBeHidden();
  for (const input of [username, password]) {
   await expect(input).not.toHaveAttribute('aria-invalid','true');
   await expect(input).not.toHaveAttribute('aria-describedby',/input-error-username/);
  }
  await expect(username.locator('..')).not.toHaveClass(/pf-m-error/);
  await expect(username.locator('..').locator('.pf-m-status')).toHaveCount(0);
  await expect(username.locator('..')).not.toHaveCSS('border-color', 'rgb(180, 35, 24)');
 }
});

for (const width of [1280, 390, 320]) {
 test(`Login validates fields independently at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width,height:844});
  await page.goto(base+'/api/auth/login');
  const login = page.locator('#username');
  const password = page.locator('#password');
  const submit = page.locator('#kc-login');
  const loginError = page.locator('#input-error-local-username');
  const passwordError = page.locator('#input-error-local-password');
  let posts = 0;
  page.on('request', request => { if (request.method() === 'POST') posts++; });
  await submit.click();
  await expect(login).toBeFocused();
  await expect(loginError).toHaveText('Введите телефон или email');
  await expect(passwordError).toHaveText('Введите пароль');
  await expect(submit).toBeEnabled();
  await expect(login).toHaveAttribute('aria-errormessage','input-error-local-username');
  await expect(password).toHaveAttribute('aria-errormessage','input-error-local-password');
  const card = page.locator('.pf-v5-c-login__main');
  await card.screenshot({path:testInfo.outputPath('empty.png')});
  await login.fill('user@');
  await expect(loginError).toHaveText('Укажите корректный email');
  await login.fill('9test@example.test');
  await expect(loginError).toHaveCount(0);
  await expect(login).not.toHaveAttribute('aria-invalid','true');
  await expect(passwordError).toBeVisible();
  await login.press('Enter');
  await expect(password).toBeFocused();
  const shortPassword = 'Введите не менее 8 символов';
  await password.fill('1234567');
  await password.press('Enter');
  await expect(passwordError).toHaveText(shortPassword);
  await expect(loginError).toHaveCount(0);
  await login.fill('+74456');
  await submit.click();
  await expect(loginError).toHaveText('Введите номер полностью');
  await expect(passwordError).toHaveText(shortPassword);
  expect(await passwordError.locator('.kc-feedback-text').evaluate(text =>
   text.scrollWidth <= text.clientWidth && text.clientHeight <= parseFloat(getComputedStyle(text).lineHeight)
  )).toBe(true);
  await card.screenshot({path:testInfo.outputPath('short-password.png')});
  await password.press('End');
  await password.press('8');
  await expect(passwordError).toHaveCount(0);
  await expect(loginError).toBeVisible();
  await password.press('Backspace');
  await expect(passwordError).toHaveText(shortPassword);
  await password.fill('12345678');
  await expect(passwordError).toHaveCount(0);
  await login.fill('+7918123456');
  await submit.click();
  await expect(loginError).toHaveText('Введите номер полностью');
  await expect(password).not.toHaveAttribute('aria-invalid','true');
  await expect(passwordError).toHaveCount(0);
  await page.locator('.neiroot-theme-toggle').click();
  await card.screenshot({path:testInfo.outputPath('phone-dark.png')});
  await login.press('End');
  await login.press('7');
  await expect(loginError).toHaveCount(0);
  await login.press('Backspace');
  await expect(loginError).toHaveText('Введите номер полностью');
  for (const address of ['test@invalid', 'a..b@example.test', 'a@-example.test']) {
   await login.fill(address);
   await submit.click();
   await expect(loginError).toHaveText('Укажите корректный email');
  }
  await login.fill('+375291234567');
  await expect(loginError).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(posts).toBe(0);
  await login.fill(`missing-${randomUUID()}@example.test`);
  await password.press('Enter');
  await expect(page.locator('#input-error-username')).toHaveText('Неверный телефон, email или пароль.');
  expect(posts).toBe(1);
  await submit.click();
  await expect(passwordError).toHaveText('Введите пароль');
  await expect(login).not.toHaveAttribute('aria-invalid','true');
  await expect(page.locator('#input-error-username')).toHaveCount(0);
  expect(posts).toBe(1);
 });
}
