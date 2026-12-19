// Optional browser smoke check, using an installed Playwright + Chromium.
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import {makeServer,openDB,localOrigin} from './server.mjs';
const db=openDB(':memory:'),server=makeServer(db);
await new Promise(resolve=>server.listen(4179,'127.0.0.1',resolve));
let browser;
try{
 browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(localOrigin);await page.getByRole('heading',{name:'Overview'}).waitFor();
 await page.getByLabel('Title',{exact:true}).fill('Review town sponsor links');
 await page.getByLabel('Priority').selectOption('high');await page.getByLabel('Next action').fill('Verify the offer');
 await page.getByRole('button',{name:'Save record'}).click();await page.getByRole('button',{name:'Review',exact:true}).waitFor();
 await page.getByLabel('Record type').selectOption('sponsor');await page.getByLabel('Business name').fill('Example sponsor');
 await page.getByLabel('Town / community').fill('Berthoud');await page.getByLabel('Status').selectOption('active');
 await page.getByLabel('Agreed or proposed monthly price ($)').fill('250');await page.getByLabel('Renewal date').fill('2027-01-01');
 await page.getByRole('button',{name:'Save record'}).click();await page.getByRole('heading',{name:'Example sponsor'}).waitFor();
 assert.equal(await page.locator('.metric').filter({hasText:'Agreed monthly value'}).locator('span').textContent(),'$250.00');
 await page.getByRole('searchbox').fill('Berthoud');assert.equal(await page.locator('.item').count(),1);
 await page.getByRole('searchbox').clear();
 await page.screenshot({path:'/tmp/inside-hq-desktop.png',fullPage:true});
 await page.setViewportSize({width:375,height:812});await page.screenshot({path:'/tmp/inside-hq-mobile.png',fullPage:true});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile horizontal overflow');
 assert.deepEqual(errors,[]);
 console.log('Browser smoke check passed: create site and sponsor, metrics, search and mobile layout.');
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));db.close();}
