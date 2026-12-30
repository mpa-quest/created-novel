
"use strict";
// 専用の一時プロファイルだけを使い、実際の同期設定と利用者の端末データには触れません。
const fs=require("node:fs"),http=require("node:http"),path=require("node:path"),os=require("node:os");
const dir=fs.mkdtempSync(path.join(os.tmpdir(),"novel-world-"));
const root=path.join(__dirname,"..");
const width=Number(process.argv[2]||390);
const syncTest=process.argv[3]==="sync";
const testFile=syncTest?"tests/sync.js":"tests/world.js";
const chrome=process.env.CHROME_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe";
const allowed=["index.html","style.css","notebook.js","search.js","world.js","world-export.js",testFile];
let browser;
const server=http.createServer((req,res)=>{
  const name=req.url.slice(1);
  if(!name)return res.end(`<iframe width="${width}" height="850" src="/index.html"></iframe>`);
  if(name==="result"){
    let result="";
    req.on("data",chunk=>result+=chunk);
    req.on("end",()=>{
      console.log(result);
      res.end();browser.kill();
      process.exit(result.startsWith(syncTest?"同期試験合格":"T29/30")?0:1);
    });
    return;
  }
  if(!allowed.includes(name))return res.writeHead(404).end();
  let src=fs.readFileSync(path.join(root,name),"utf8");
  if(name==="index.html"){
    res.setHeader("Content-Type","text/html;charset=utf-8");
    src=src.replace(/<link[^>]*https[^>]*>/g,"").replace("init();</script>",`window.confirm=()=>true;
    function report(x){fetch("/result",{method:"POST",body:String(x)})}
    window.onerror=m=>report(m);
    window.alert=m=>report(m);
    </script><script src="/${testFile}"></script>`);
  }else res.setHeader("Content-Type",name.endsWith("css")?"text/css":"application/javascript");
  res.end(src);
});
server.listen(0,"127.0.0.1",()=>{
  browser=require("node:child_process").spawn(chrome,["--headless","--disable-background-networking","--no-first-run","--user-data-dir="+dir,"--window-size=1500,1000","http://127.0.0.1:"+server.address().port],{windowsHide:true,stdio:"ignore"});
  browser.on("error",e=>{console.error(e);process.exit(1)});
});
setTimeout(()=>{browser.kill();process.exit(1)},60000);

