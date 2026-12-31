
"use strict";

const wcParts=["設定本文","美術設定画像","人物・モデル・容姿・衣装","人物の参考画像","武具・小道具・資料","箱書き・場面","描写上の注意","歴史考証","地域・時期","未確定事項"];


/** 確定前の設定や候補・旧版画像は明示的に選択した場合だけ含めます。 */
function wcOutputPanel(x){
  return `${wcBtn("bundle","参考資料をまとめて出力")}<details><summary>この設定の簡易出力</summary><div class="wc-check">${[...wcParts,"候補・旧版・採用状態不明も含める","未確定の設定も含める"].map((l,i)=>`<label><input type="checkbox" data-part="${i}" ${i<wcParts.length?"checked":""}> ${l}</label>`).join("")}</div>
  <div class="bar"><select id="wc-format">${wcOptions(wcPairs(["ZIP","JSON","Markdown","テキスト"]))}</select>${wcBtn("export","選択して出力")}</div></details>`;
}


/** 参照先がない場合は空欄を推測で埋めず、未確認と明示します。 */
function wcPackage(x,w,include){
  const data={設定名:x.title,設定状態:x.status},images=[];
  const people=S.chars.filter(c=>x.people.includes(c.id));
  const items=wcRefs().filter(r=>x.refs.includes(r.id));
  const variants=x.variants.map(v=>({地域:wcFind(w.regions,v.region)?.name||"共通",年代:v.era,時期:v.period,箱書き:wcFind(S.scenes,v.scene)?.title||"未確認",説明:v.text,画像:v.images.filter(id=>include(1)&&x.images.some(i=>i.id===id&&(include(10)||i.state==="採用")))}));
  const add=(k,a)=>data[k]=a.length?a:"未確認";
  const picture=(o,id)=>(include(10)||o.imgStates?.[id]==="採用")&&images.push({id,title:o.imgTitles?.[id]||"未確認",source:o.title||o.name,state:o.imgStates?.[id]||"状態未確認"});
  if(include(0)){
    data.分類=x.cats.map(id=>wcTrail(w,id));data.概要=x.summary;data.タグ=x.tags;
    for(const k of wcDetails)if(![6,7,8,9,11].includes(wcDetails.indexOf(k))&&x[k])data[k]=x[k];
  }
  if(include(1))images.push(...x.images.filter(i=>include(10)||i.state==="採用"));
  if(include(2))add("関連人物",people.map(rpAppearance));
  if(include(3)){
    add("人物参考資料",people.map(c=>({人物名:c.name,画像:c.imgs?.length||"未確認"})));
    for(const c of people)for(const id of c.imgs||[])picture(c,id);
  }
  if(include(4)){
    add("武具・小道具・参考資料",items.map(({title,texts,body})=>({title,texts,body})));
    for(const r of items)for(const id of r.imgs||[])picture(r,id);
  }
  if(include(5))add("関連箱書き",S.scenes.filter(s=>wcBoxes(x).includes(s.id)).map(({title,event,place,time,memo,role})=>({title,event,place,time,memo,role})));
  if(include(6))for(const k of wcDetails.slice(8,10))data[k]=x[k];
  if(include(7))add("歴史考証",x.evidence.map(rpEvidence));
  if(include(8)){
    data.対象地域=wcRegions(x).map(id=>wcFind(w.regions,id)?.name);
    data.年代=x.era;data.物語内の時期=x.period||"未確認";
    data.地域差=x.地域による違い;data.時期差=x.時期による変化;
    add("地域・時期別資料",variants);
  }
  if(include(9)){
    data.未確定事項=x.未確定事項;
    data.継続調査=x.evidence.map(e=>e.継続調査項目).filter(Boolean);
  }
  if(include(1)||include(3)||include(4))add("画像一覧",images);
  return {data,images};
}


/** 無圧縮ZIP用の検査値を計算します。画像はすでに圧縮されています。 */
function wcCrc(bytes){
  let c=-1;
  for(const b of bytes){
    c^=b;
    for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);
  }
  return (c^-1)>>>0;
}


/** 各ファイルを順番に読み、UTF-8の名前を持つZIPにまとめます。 */
async function wcZip(files){
  const body=[],index=[],encoder=new TextEncoder();
  let offset=0,length=0;
  const header=(...values)=>{
    const bytes=[];
    for(const [n,size] of values)for(let j=0;j<size;j++)bytes.push((n>>>(8*j))&255);
    return Uint8Array.from(bytes);
  };
  for(const entry of files){
    const value=entry[1];
    const bytes=typeof value==="string"?encoder.encode(value):await value();
    if(bytes===null)continue;
    const filename=encoder.encode(entry[0]);
    if(offset+bytes.length>0xffffff00||files.length>=65535)throw Error("容量が大きすぎます。出力項目を減らしてください。");
    const fields=header([20,2],[2048,2],[0,2],[0,2],[33,2],[wcCrc(bytes),4],[bytes.length,4],[bytes.length,4],[filename.length,2],[0,2]);
    body.push(new Blob([header([0x04034b50,4]),fields,filename,bytes]));
    index.push(header([0x02014b50,4],[20,2]),fields,header([0,10],[offset,4]),filename);
    offset+=30+filename.length+bytes.length;
    length+=46+filename.length;
  }
  // 索引は1件が4つの部品に分かれます。終端の両方の件数には、実際に収録したファイル数を使います。
  const count=body.length;
  return new Blob([...body,...index,header([0x06054b50,4],[0,4],[count,2],[count,2],[length,4],[offset,4],[0,2])],{type:"application/zip"});
}


/** 選択項目を出力し、原本はZIPを作る時だけ読み込みます。 */
async function wcOutput(x){
  const include=n=>wcDialog.querySelector(`[data-part="${n}"]`).checked;
  if(x.status!=="確定"&&!include(11))throw Error("「未確定の設定も含める」を選択してください。");
  const {data,images}=wcPackage(x,wcData(),include);
  const format=byId("wc-format").value;
  const name=(x.title||"設定").replace(/[\\/:*?"<>|]/g,"_");
  const json=o=>JSON.stringify(o,null,2);
  const text=md=>Object.entries(data).filter(([,v])=>v!=null).map(([k,v])=>(md?"## ":"")+k+"\n"+(typeof v==="string"?v:json(v))).join("\n\n");
  if(format!=="ZIP"){
    const ext={Markdown:"md",JSON:"json",テキスト:"txt"}[format];
    return wcDownload(new Blob([ext==="json"?json(data):text(ext==="md")],{type:"text/plain;charset=utf-8"}),name+"."+ext);
  }
  const ids=[...new Set(images.map(i=>i.id))],map=[];
  const files=[["設定本文.md",text(true)],["資料一覧.json",json(data)]];
  for(const [n,id] of ids.entries()){
    const file="images/"+(n+1);
    const entry=[file,async()=>{
      wcProgress(`画像を収録中 ${n+1}/${ids.length}`);
      const src=await rpOriginal(id,new AbortController().signal);
      const ext=src.match(/^data:image\/([a-z0-9]+)/i)?.[1]||"bin";
      entry[0]=file+"."+ext;
      for(const i of map)if(i.ファイル===file)i.ファイル=entry[0];
      return new Uint8Array(await (await fetch(src)).arrayBuffer());
    }];
    files.push(entry);
    for(const i of images.filter(i=>i.id===id))map.push({ファイル:file,登録タイトル:i.title,採用状態:i.state,画像ID:id});
  }
  files.push(["ファイル対応表.json",async()=>new TextEncoder().encode(json(map))]);
  files.push(["manifest.json",async()=>new TextEncoder().encode(json({作品ID:WL.cur,出力目的:"簡易出力",資料ID:x.id,版:x.revision,関連経路:{人物:x.people,資料:x.refs,箱書:wcBoxes(x)},画像:map,取得不能:[]}))]);
  wcDownload(await wcZip(files),name+".zip");
}

