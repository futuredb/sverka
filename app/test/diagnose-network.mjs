// Read-only transport probe of the configured build. No authentication or screenshots.
import {fileURLToPath} from 'node:url';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= fileURLToPath(new URL('../.browsers',import.meta.url));
const {chromium,webkit}=await import('playwright');
const url=process.argv[2];if(!url)throw new Error('Provide a build URL');
for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
 for(let attempt=1;attempt<=3;attempt++){
  const start=Date.now();let browser;
  try{
   browser=await engine.launch({headless:true});
   const page=await browser.newPage({viewport:{width:393,height:760},deviceScaleFactor:1,locale:'ru-RU',reducedMotion:'reduce',acceptDownloads:false});
   const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:12000});
   console.log(JSON.stringify({name,attempt,version:browser.version(),status:response?.status(),path:new URL(page.url()).pathname,ms:Date.now()-start}));
  }catch(e){console.log(JSON.stringify({name,attempt,error:e.message.split('\n')[0],ms:Date.now()-start}));}
  finally{await browser?.close();}
 }
}
