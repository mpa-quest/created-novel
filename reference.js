"use strict";

// 作品の保存領域から分離した、出力画面専用の状態です。キーには種類と実IDを使います。
const rpKinds={world:"世界観",people:"人物",refs:"資料・小道具",scenes:"箱書",pairs:"人物関係",evidence:"考証",memo:"メモ"};
const rpPresets={
  画像作成:["外見","本文","注意","画像","地域・時期"],
  執筆:["本文","外見","生い立ち","注意","地域・時期"],
  歴史考証:["本文","考証","注意","地域・時期"]
};
const rpParts=[...new Set(Object.values(rpPresets).flat())];
const rpStates=["採用","候補","旧版","未採用","状態未確認"];


/** 表示や原文には触れず、検索文字列だけを正規化します。 */
function rpNormalize(value){
  return String(value??"").normalize("NFKC").toLowerCase().replace(/\s/g,"").replace(/纏/g,"纒")
    .replace(/天?香[久具]山/g,"香久山").replace(/白銀剣/g,"白剣");
}


/** 行頭の明示的な場面見出しだけを分割し、共通部分はどの場面にも残します。 */
function rpLooks(p){
  const [common,...parts]=String(p.look||"").split(/(?=^＜[^＞\n]+＞)/mu);
  if(common.startsWith("＜"))parts.unshift(common);
  const intro=common.startsWith("＜")?"":common;
  return parts.map(text=>({label:text.slice(1,text.indexOf("＞")),text:intro+text}));
}


/** 見た目欄の見出しと自由項目を読みます。記述がないときは推測しません。 */
function rpAppearance(p){
  const extra=Array.isArray(p.extra)?p.extra:[];
  const lines=String(p.look||"").split(/\r?\n/).map(line=>line.match(/^\s*[・•●\-]*\s*([^:：]{1,22})[:：]\s*(.+)/))
    .filter(Boolean).map(m=>({k:m[1].trim(),v:m[2]}));
  const get=(re,fields=[...lines,...extra])=>fields.filter(f=>re.test(f.k)&&f.v).map(f=>f.k+"："+f.v).join("\n");
  const value=v=>v==null||v===""?"未登録":v;
  // 自由記述は該当する原文をそのまま抜粋し、記載がないと断定しません。
  const detail=re=>get(re)||String(p.look||"").split(/(?<=[。！？])|\r?\n/).filter(t=>re.test(t)).join("\n")||
    (p.look?"独立項目なし（容姿原文を参照）":"未登録");
  const actor=p.actor||get(/俳優|実写|^モデル$|容姿モデル/,extra);
  const voice=p.voice||get(/声優|声のモデル/,extra);
  return {人物名:value(p.name),別名:value(p.alias),俳優モデル:value(actor),声優モデル:value(voice),
    年齢:value(p.age),身長:value(p.height),体重:value(p.weight),体格:value(p.build||detail(/体格|骨格|体型/)),
    容姿:value(p.look),髪型:value(p.hair||detail(/髪|頭髪/)),髪飾り:value(detail(/髪飾|かんざし|くし|髪留/)),
    衣装:value(p.costume||detail(/服|衣装|装束|鎧|防具|装い|袖|着物|着用|腰布|麻衣/)),装身具:value(detail(/装飾|装身|髪飾|アクセサリー/)),
    表情と仕草:value(detail(/目|表情|仕草|癖|姿勢/)),特徴:[p.trait,p.talent].filter(Boolean).join("\n")||"未登録",
    時期別の外見:value(get(/外見|衣装|髪型|時期|年齢|場面/,extra)),画像作成時の注意:value(get(/画像|描写|注意/,extra)),補足:p.other};
}


/** 現在の作品だけで参照グラフを構築します。親子関係は表示用で、自動取得には使いません。 */
function rpIndex(work,project){
  const nodes=new Map(),bad=[],w=work.world||{entries:[],regions:[],cats:[]};
  const add=(type,x,title,group="",owner="")=>{
    if(!x.id||x.deleted)return;
    const key=type+":"+x.id;
    if(nodes.has(key)){bad.push("重複ID "+key);return}
    nodes.set(key,{key,type,x,title:title||"名称未登録",group,owner,edges:new Set(),missing:[]});
  };
  for(const p of work.chars)add("people",p,p.name,p.alias);
  for(const g of work.refs)for(const x of g.items)add("refs",x,x.title,g.name);
  for(const x of work.scenes)add("scenes",x,x.title,["","大箱","中箱","小箱"][x.lv]);
  for(const x of work.memos||[])add("memo",x,x.title);
  for(const x of work.relationships||[])add("pairs",x,[x.aId,x.bId].map(id=>nodes.get("people:"+id)?.title||"参照先不明").join(" ↔ "));
  for(const x of wcLive(w)){
    add("world",x,x.title,x.cats.map(c=>wcTrail(w,c)).join(" ／ "));
    for(const e of x.evidence)add("evidence",e,e.資料名,e.kind,"world:"+x.id);
  }
  for(const n of nodes.values()){
    const {type,x}=n;
    const link=(kind,ids=[])=>{
      for(const id of ids||[]){
        if(!id)continue;
        const key=kind+":"+id,target=nodes.get(key);
        if(!target){n.missing.push(key);continue}
        if(target===n)continue;
        n.edges.add(key);target.edges.add(n.key);
      }
    };
    if(type==="world"){
      for(const k of ["people","refs","pairs"])link(k,x[k]);
      link("world",x.links);link("scenes",wcBoxes(x));link("evidence",x.evidence.map(e=>e.id));
    }
    if(type==="people")link("refs",x.keyItems);
    if(type==="scenes")link("people",x.cids);
    if(type==="pairs"){link("people",[x.aId,x.bId]);link("scenes",x.sceneIds)}
    n.search=rpNormalize([n.title,n.group,x.ruby,x.alias,x.summary,x.tags,x.look,x.actor,x.voice,x.images?.map(i=>i.title),x.body,x.event,x.詳細説明,x.資料ID,x.id].join(" "));
  }
  const rules=(work.memos||[]).filter(m=>/^(画像作成|画像生成)(の)?(ルール|規則|方針)$/.test(m.title?.trim())).map(m=>m.body);
  if(typeof work.imageRules==="string")rules.unshift(work.imageRules);
  const periods=[];
  for(const n of nodes.values())if(n.type==="world")for(const v of n.x.variants){
    periods.push({key:n.key+"/"+v.id,owner:n.key,v,name:n.title+" ／ "+[v.period,v.era,w.regions.find(r=>r.id===v.region)?.name,nodes.get("scenes:"+v.scene)?.title].filter(Boolean).join("・")});
  }
  return {nodes,w,project,work,bad,periods,rules:rules.filter(Boolean).join("\n")};
}


/** 出力時の指定は一時的です。再取得しても作品・採用状態・リンクを書き換えません。 */
function rpOptions(keys=[]){
  return {roots:new Set(keys),omit:new Set(),depth:1,purpose:"画像作成",parts:new Set(rpPresets.画像作成),
    states:new Set(["採用"]),skip:new Set(),looks:new Map(),phase:"",rules:"",limits:{},notes:""};
}


/** 作品別の外部指定はタイトル・作品ID・対象実IDが一致した場合のみ使用できます。 */
function rpProfile(idx,p){
  if(!p||p.project!==idx.project||p.title!==idx.work.title||typeof p.rules!=="string")throw Error("作品名または作品IDが一致しません。");
  for(const [phase,ids] of Object.entries(p.limits||{})){
    if(!idx.periods.some(t=>t.key===phase)||!Array.isArray(ids)||ids.some(k=>!idx.nodes.has(k)))throw Error("時期または資料のIDが一致しません。");
  }
  return {rules:p.rules,limits:p.limits||{}};
}


/** 幅優先で最短経路と同距離の参照元を記録します。除外した資料を経由して再取得しません。 */
function rpWalk(idx,opt){
  const paths=new Map(),errors=[...idx.bad],queue=[],excluded=new Set(opt.limits[opt.phase]||[]);
  const phase=idx.periods.find(t=>t.key===opt.phase);
  // 明示された連番の期と、関連先の名称に完全一致する増築記録だけを扱います。
  // 自由な年代・文章や、同名の候補が複数ある場合は決めつけません。
  if(phase&&!Object.hasOwn(opt.limits,opt.phase)){
    const seq=idx.periods.filter(t=>t.owner===phase.owner);
    if(seq.every((t,i)=>new RegExp("^第"+(i+1)+"期(?:・|$)").test(t.v.period))){
      const links=[...idx.nodes.get(phase.owner).edges].map(k=>idx.nodes.get(k)).filter(n=>n.type==="world");
      for(const later of seq.slice(seq.indexOf(phase)+1)){
        const match=links.filter(n=>later.v.text===n.title+"を増築する。");
        if(match.length===1)excluded.add(match[0].key);
      }
    }
  }
  const inactive=(key)=>{
    if(excluded.has(key))return true;
    const n=idx.nodes.get(key);
    return n?.owner&&excluded.has(n.owner);
  };
  const add=(key,depth,prev)=>{
    if(inactive(key)||opt.omit.has(key))return;
    if(key.startsWith("evidence:")&&!opt.parts.has("考証")&&!opt.roots.has(key))return;
    const n=idx.nodes.get(key);
    if(!n){errors.push("参照先不明 "+key);return}
    const old=paths.get(key);
    if(old){if(old.depth===depth&&prev)old.via.push(prev);return}
    paths.set(key,{depth,via:prev?[prev]:[]});queue.push(key);
  };
  for(const k of opt.roots)add(k,0);
  for(const k of queue){
    const n=idx.nodes.get(k),depth=paths.get(k).depth;
    if(depth>=opt.depth)continue;
    for(const dst of n.edges)add(dst,depth+1,k);
    for(const m of n.missing)errors.push(n.title+" ／ 参照先不明 "+m);
  }
  return {paths,errors,phase,excluded};
}


/** 画像の版と採用状態を参照ごとに保持。状態のない既存画像には採用を推定しません。 */
function rpImages(n,phase){
  const x=n.x;
  if(n.type==="world"){
    const scoped=new Set(x.variants.flatMap(v=>v.images));
    return x.images.filter(i=>phase?.owner!==n.key||!scoped.has(i.id)||phase.v.images.includes(i.id));
  }
  return (x.imgs||x.imageIds||[]).map(id=>({id,title:x.imgTitles?.[id],state:x.imgStates?.[id]}));
}


/** 史実性と作品内の決定は別欄にします。資料IDがあっても確認済みにしません。 */
function rpEvidence(x){
  return {...x,確認状況:x.check||"未確認",原典:x.原典URL||x.URL||"未確認",ページ:x.該当ページ||"未確認",
    図番号:x.図番号||"未確認",継続調査:x.継続調査項目||"未登録"};
}


/** 出力対象に選んだ項目のみ、元データに手を加えずに整形します。 */
function rpRecord(idx,n,opt,phase){
  const {type,x}=n,has=k=>opt.parts.has(k),data={};
  if(type==="people"){
    data.別名=x.alias;
    if(has("外見")){
      const scene=rpLooks(x)[opt.looks.get(n.key)];
      Object.assign(data,rpAppearance(scene?{...x,look:scene.text}:x));
      if(scene)data.外見の場面=scene.label;
    }
    if(has("生い立ち"))Object.assign(data,{立場:x.role,生い立ち:x.past,性格:x.trait,特技:x.talent,能力:x.skill,欲望:x.want,背景:x.secret,その後:x.after,台詞:x.quotes});
    if(has("本文"))data.追加項目=x.extra;
  }else if(type==="world"){
    data.作品内状態=x.status;
    if(has("本文")){
      data.概要=x.summary;data.タグ=x.tags;
      for(const k of wcDetails.slice(0,6))if(x[k])data[k]=x[k];
    }
    if(has("注意")||has("考証"))for(const k of wcDetails.slice(8))if(x[k])data[k]=x[k];
    if(has("地域・時期")){
      data.地域=wcRegions(x).map(id=>idx.w.regions.find(r=>r.id===id)?.name||"参照先不明");
      data.年代=x.era;data.時期=x.period;
      if(phase?.owner!==n.key){
        data.地域差=x.地域による違い;data.時期差=x.時期による変化;
      }
      data.差分=x.variants.filter(v=>phase?.owner!==n.key||phase.v.id===v.id).map(v=>({
        ID:v.id,地域:idx.w.regions.find(r=>r.id===v.region)?.name,時期:v.period,年代:v.era,
        箱書:idx.nodes.get("scenes:"+v.scene)?.title,説明:v.text}));
    }
  }else if(type==="evidence")Object.assign(data,rpEvidence(x));
  else if(type==="scenes")Object.assign(data,{場所:x.place,時期:x.time,役割:x.role,出来事:x.event,メモ:x.memo,本文:has("本文")?x.text:undefined});
  else if(type==="pairs")Object.assign(data,{関係:x.tags,補足:x.customTags,方向:x.directions,変化:x.turns});
  else Object.assign(data,{本文:x.body,項目:x.texts});
  return data;
}


/** プレビューとダウンロードで同じ一覧を利用。原本の読み込みはここでは行いません。 */
function rpPlan(idx,opt){
  const {paths,errors,phase,excluded}=rpWalk(idx,opt);
  const records=[],pics=new Map(),choices=[];
  const active=key=>paths.has(key)&&!(idx.nodes.get(key).type==="evidence"&&!opt.parts.has("考証")&&!opt.roots.has(key));
  for(const [key,route] of paths){
    if(!active(key))continue;
    const n=idx.nodes.get(key),x=n.x;
    const record={key,id:x.id,種類:rpKinds[n.type],名称:n.title,分類:n.group,版:x.revision,更新:x.updated,
      階層:route.depth,経由:route.via.filter(active),内容:rpRecord(idx,n,opt,phase)};
    records.push(record);
    if(!opt.parts.has("画像"))continue;
    for(const i of rpImages(n,phase)){
      if(!i.id){errors.push(n.title+" ／ 画像の参照先不明");continue}
      const state=rpStates.includes(i.state)?i.state:"状態未確認";
      const info={資料:key,タイトル:i.title||"未登録",採用状態:state,版:i.revision,旧版ID:i.previous,種類:i.type,説明:i.description||i.note,保存名:"img_"+i.id+".txt",元ファイル名:i.fileName};
      const token=JSON.stringify([key,i.id]);
      const selected=opt.states.has(state)&&!opt.skip.has(token);
      choices.push({id:i.id,token,info,selected});
      if(!selected)continue;
      if(!pics.has(i.id))pics.set(i.id,{id:i.id,参照:[]});
      pics.get(i.id).参照.push(info);
    }
  }
  const manifest={作品ID:idx.project,作品名:idx.work.title,出力目的:opt.purpose,最大階層:opt.depth,
    項目:[...opt.parts],場面指定:phase?.name||"指定なし",場面メモ:opt.notes,
    画像作成ルール:opt.purpose==="画像作成"?[idx.rules,opt.rules].filter(Boolean).join("\n")||"未登録":undefined,
    資料:records.map(({内容,...meta})=>meta),画像:[...pics.values()],取得不能:errors};
  return {manifest,records,choices,excluded};
}


/** 読みやすい本文を作成し、考証と創作設定を分けて明示します。 */
function rpText(plan,markdown){
  const m=plan.manifest;
  const lines=[(markdown?"# ":"")+m.作品名+" ／ "+m.出力目的,m.場面指定,m.場面メモ];
  if(m.画像作成ルール)lines.push("画像作成ルール",m.画像作成ルール);
  if(m.項目.includes("考証"))lines.push("A 発掘・地形資料 ／ B 歴史的推定 ／ C 文献・伝承 ／ D 創作設定。現地観察のみで古代の事実を確定しない。");
  for(const r of plan.records){
    lines.push((markdown?"## ":"")+r.名称+"（"+r.種類+"・"+r.id+"）");
    for(const [k,v] of Object.entries(r.内容))if(v!=null&&v!=="")lines.push(k+"　"+(typeof v==="string"?v:JSON.stringify(v,null,2)));
    for(const img of m.画像)for(const i of img.参照)if(i.資料===r.key)lines.push("画像　"+i.タイトル+" ／ "+i.採用状態+" ／ "+img.id);
  }
  if(m.取得不能.length)lines.push("取得できなかった資料",...m.取得不能);
  return lines.join("\n\n");
}


/** 読取専用。端末にない原本も送信待ちフラグや同期時刻を更新せずに取得します。 */
async function rpOriginal(id,signal){
  signal.throwIfAborted();
  const local=IMG[id]||await kvGet("I:"+id);
  if(local)return local;
  if(!navigator.onLine||!ST.cfg)throw Error("端末に原本がありません。接続と同期設定をご確認ください。");
  signal.throwIfAborted();
  const res=await call({op:"imgget",iid:id},90000,signal);
  if(!res.ok||!res.data)throw Error(res.error||"原本が見つかりません。");
  return res.data;
}


/** 一枚ごとに読み込んでZIP部品へ変換します。失敗した原本は対応表と一覧に残します。 */
async function rpArchive(plan,signal,progress,load=rpOriginal){
  const m=structuredClone(plan.manifest),map=[],files=[];
  const json=x=>JSON.stringify(x,null,2);
  for(const [index,pic] of m.画像.entries()){
    const entry=["",async()=>{
      signal.throwIfAborted();
      progress(index,m.画像.length,pic.参照[0].タイトル);
      try{
        const src=await load(pic.id,signal);
        signal.throwIfAborted();
        const type=src.match(/^data:image\/(png|jpeg|jpg|webp|gif|avif);base64,/i)?.[1];
        if(!type)throw Error("画像形式を確認できません。");
        const bytes=new Uint8Array(await (await fetch(src,{signal})).arrayBuffer());
        if(!bytes.length)throw Error("空の画像です。");
        entry[0]=pic.ファイル="images/"+(index+1)+"."+type;
        for(const info of pic.参照)map.push({ファイル:entry[0],画像ID:pic.id,登録タイトル:info.タイトル,...info});
        return bytes;
      }catch(e){
        signal.throwIfAborted();
        pic.取得失敗=e.message;
        m.取得不能.push(pic.参照[0].タイトル+"（"+pic.id+"）取得失敗　"+e.message);
        return null;
      }
    }];
    files.push(entry);
  }
  const encode=fn=>async()=>{signal.throwIfAborted();return new TextEncoder().encode(fn())};
  files.push(["設定本文.md",encode(()=>rpText({...plan,manifest:m},true))],
    ["資料一覧.json",encode(()=>json(plan.records))],["ファイル対応表.json",encode(()=>json(map))],
    ["manifest.json",encode(()=>json(m))]);
  const blob=await wcZip(files);
  signal.throwIfAborted();
  progress(m.画像.length,m.画像.length,"完了");
  return {blob,manifest:m};
}


/** 各画面で選ばれている実IDを共通の出力画面へ渡します。 */
function rpLaunch(main){
  if(!["world","chars","scenes","refs","memos"].includes(tab))return;
  let key="";
  if(tab==="chars")key=SEL.relationship?"pairs:"+SEL.relationship:"people:"+S.chars[SEL.chars]?.id;
  if(tab==="scenes")key="scenes:"+SEL.scene;
  if(tab==="refs"){
    const {cur,ii}=refSel();
    if(cur?.sc==="w")key="refs:"+cur.g.items[ii]?.id;
  }
  const bar=document.createElement("div");
  bar.className="bar rp-launch";
  bar.innerHTML='<button type="button" class="sec sm">参考資料をまとめて出力</button>';
  bar.firstChild.onclick=()=>rpOpen(key);
  main.prepend(bar);
}


/** 選択と検索を分けて保持するので、分類の切替や再表示で選択は消えません。 */
function rpOpen(key,draft){
  const project=WL.cur,source=S;
  let work=S;
  if(draft){
    const w=wcData();
    work={...S,world:{...w,entries:[...w.entries.filter(x=>x.id!==draft.id),structuredClone(draft)]}};
  }
  const idx=rpIndex(work,project),opt=rpOptions(idx.nodes.has(key)?[key]:[]);
  const dialog=document.createElement("dialog");
  dialog.className="rp";
  const options=list=>list.map(([value,label])=>`<option value="${esc(value)}">${esc(label)}</option>`).join("");
  const names=arr=>options(arr.map(s=>[s,s]));
  dialog.innerHTML=`<header class="bar"><strong>参考資料パッケージ</strong><span class="hint">${esc(work.title)}</span>
    <button type="button" class="sec sm" id="rp-close">閉じる</button></header>
    <fieldset id="rp-form"><div class="bar">
    <label>目的<select id="rp-goal">${names(Object.keys(rpPresets))}</select></label>
    <label>取得範囲<select id="rp-range"><option value="0">選択のみ</option><option selected value="1">直接関連まで</option><option value="2">間接関連を含む</option></select></label>
    <label id="rp-limit" hidden>最大階層<input id="rp-depth" type="number" min="2" max="12" value="2"></label></div>
    <div class="rp-tags" id="rp-parts"></div>
    <details><summary>地域・時期と作品別ルール</summary>
    <div id="rp-looks"></div>
    <label class="f">時期・地域の指定<select id="rp-phase"><option value="">指定なし（全差分）</option>${options(idx.periods.map(p=>[p.key,p.name]))}</select></label>
    <p class="hint">選択した設定の差分と対象画像を絞り込みます。他の資料は除外指定がある場合だけ外します。連番の期に明記された増築も反映します。原文や配置図には別時期の記述が残る場合があります。</p>
    <label class="f">作品別の指定を読み込む（JSON）<input type="file" id="rp-profile" accept=".json"></label>
    <label class="f">今回の場面・衣装などの指定<textarea id="rp-note"></textarea></label>
    <label class="f">画像作成ルールの補足（作品の登録内容を優先）<textarea id="rp-rules"></textarea></label>
    <p class="hint">指定はこの画面を閉じるまで有効です。作品のメモ「画像作成ルール」も参照します。</p></details>
    <div class="rp-grid"><section><h3>資料を選択</h3>
    <input type="search" id="rp-query" placeholder="名前・別名・本文・ID" aria-label="資料検索">
    <div class="bar"><select id="rp-kind" aria-label="資料種別"><option value="">すべての種類</option>${options(Object.entries(rpKinds))}</select>
    <select id="rp-category" aria-label="世界観の分類"><option value="">全分類</option>${options(wcCats(idx.w))}</select></div>
    <div class="rp-list" id="rp-list"></div></section>
    <section><div class="bar"><h3>選択済み</h3><button class="sec sm" id="rp-clear">全解除</button></div>
    <div id="rp-selected" class="rp-list"></div><div class="bar"><h3>関連資料</h3><button id="rp-reset" class="sec sm">除外を戻す</button></div>
    <div id="rp-auto" class="rp-list"></div></section></div>
    <details id="rp-pictures"><summary>画像の採用状態と個別選択</summary><div class="rp-tags" id="rp-states"></div>
    <div id="rp-images" class="rp-list"></div></details>
    <details><summary>出力内容をプレビュー</summary><pre id="rp-preview"></pre></details></fieldset>
    <footer><div id="rp-count"></div><div class="bar"><select id="rp-format" aria-label="出力形式">${names(["ZIP","Markdown","JSON","テキスト","テキストコピー"])}</select>
    <button class="pri" id="rp-start">出力</button><button class="sec" id="rp-cancel" hidden>中止</button></div>
    <div id="rp-status" role="status"></div></footer>`;
  const el=id=>dialog.querySelector("#rp-"+id);
  let current,controller;
  const box=(prop,k,label,on)=>`<label><input type="checkbox" data-${prop}="${esc(k)}" ${on?"checked":""}> ${esc(label)}</label>`;
  const label=n=>rpKinds[n.type]+" ／ "+n.title;
  const refreshList=()=>{
    const q=rpNormalize(el("query").value),type=el("kind").value,cat=el("category").value;
    const rows=[...idx.nodes.values()].filter(n=>(!type||type===n.type)&&n.search.includes(q)&&
      (!cat||n.type==="world"&&n.x.cats.some(c=>wcPath(idx.w,c).some(a=>a.id===cat))));
    el("list").innerHTML=rows.map(n=>box("pick",n.key,label(n)+(n.group?" · "+n.group:"")+" ["+n.x.id+"]",opt.roots.has(n.key))).join("")||"該当なし";
  };
  // 端末キャッシュのサムネイルだけを使用し、プレビューで原本を取得しません。
  const thumbs=new IntersectionObserver(entries=>{
    for(const item of entries)if(item.isIntersecting){
      const img=item.target;
      thumbs.unobserve(img);
      kvGet("T:"+img.dataset.rpThumb).then(src=>{
        if(src&&img.isConnected){img.src=src;img.style.visibility="visible"}
      }).catch(()=>{img.title="サムネイル取得失敗"});
    }
  });
  const preview=()=>{
    current=rpPlan(idx,opt);
    const {records,manifest:m,choices,excluded}=current;
    el("looks").innerHTML=records.map(r=>{
      const n=idx.nodes.get(r.key);
      if(n.type!=="people"||!opt.parts.has("外見"))return "";
      const sections=rpLooks(n.x);
      return sections.length?`<label class="f">${esc(n.title)}の外見<select data-look="${esc(n.key)}"><option value="">全場面</option>${options(sections.map((v,i)=>[String(i),v.label]))}</select></label>`:"";
    }).join("");
    for(const select of el("looks").querySelectorAll("select"))select.value=opt.looks.get(select.dataset.look)??"";
    const title=k=>idx.nodes.has(k)?label(idx.nodes.get(k)):k;
    el("parts").innerHTML=rpParts.map(p=>box("partpick",p,p,opt.parts.has(p))).join("");
    el("selected").innerHTML=[...opt.roots].map(k=>box("pick",k,title(k)+(excluded.has(k)?"（時期対象外）":""),true)).join("")||"左の一覧から資料を選択してください。";
    el("auto").innerHTML=records.filter(r=>r.階層).map(r=>box("related",r.key,title(r.key)+" ← "+r.経由.map(title).join("、")+"（"+r.階層+"階層）",true)).join("")+
      [...opt.omit].map(k=>box("related",k,"除外中　"+title(k),false)).join("")||"なし";
    el("states").innerHTML=rpStates.map(s=>box("statepick",s,s+" "+choices.filter(c=>c.info.採用状態===s).length,opt.states.has(s))).join("");
    const area=el("images");
    thumbs.disconnect();
    area.innerHTML=choices.filter(c=>opt.states.has(c.info.採用状態)).map(c=>box("pic",c.token,c.info.タイトル+" ／ "+c.info.採用状態+" · "+title(c.info.資料),c.selected)).join("")||"選択中の状態に該当する画像がありません。";
    for(const input of area.querySelectorAll("[data-pic]")){
      const thumb=document.createElement("img");
      thumb.width=48;thumb.height=42;thumb.alt="";thumb.style.cssText="object-fit:contain;visibility:hidden";
      thumb.dataset.rpThumb=JSON.parse(input.dataset.pic)[1];
      input.after(thumb);thumbs.observe(thumb);
    }
    el("pictures").hidden=!opt.parts.has("画像");
    el("count").textContent="資料 "+records.length+"件 ／ 画像 "+m.画像.length+"点（対象候補 "+new Set(choices.map(c=>c.id)).size+"点）"+(excluded.size?" ／ 時期除外 "+[...excluded].map(title).join("、"):"");
    el("preview").textContent=rpText(current,true);
    el("start").disabled=!records.length;
    el("preview").textContent+=m.画像.length?"\n\n画像原本はZIPにのみ収録します。":"";
    el("status").textContent=m.取得不能.join("\n");
    el("start").textContent="出力";
  };
  const toggle=(set,k,on)=>on?set.add(k):set.delete(k);
  dialog.oninput=e=>{
    const t=e.target;
    if(t===el("query"))refreshList();
    if(t===el("rules")||t===el("note")){
      opt.rules=el("rules").value;opt.notes=el("note").value;preview();
    }
  };
  dialog.onchange=async e=>{
    const t=e.target,d=t.dataset,on=t.checked;
    if(t===el("query")||t===el("note")||t===el("rules")||t===el("format"))return;
    if(t===el("profile")){
      if(!t.files[0])return;
      try{
        Object.assign(opt,rpProfile(idx,JSON.parse(await t.files[0].text())));
        el("rules").value=opt.rules;
      }catch(err){el("status").textContent=err.message;return}
      finally{t.value=""}
    }
    if(t===el("goal")){
      opt.purpose=t.value;opt.parts=new Set(rpPresets[t.value]);opt.states=new Set(["採用"]);
    }
    if(t===el("phase"))opt.phase=t.value;
    if(t===el("range")||t===el("depth")){
      const indirect=el("range").value==="2";
      el("limit").hidden=!indirect;
      opt.depth=indirect?Math.max(2,Math.min(12,Math.floor(+el("depth").value))):+el("range").value;
      el("depth").value=indirect?opt.depth:2;
    }
    if(d.look)opt.looks.set(d.look,t.value);
    if(d.pick){toggle(opt.roots,d.pick,on);toggle(opt.omit,d.pick,!on)}
    if(d.related)toggle(opt.omit,d.related,!on);
    if(d.partpick)toggle(opt.parts,d.partpick,on);
    if(d.statepick)toggle(opt.states,d.statepick,on);
    if(d.pic)toggle(opt.skip,d.pic,!on);
    if(t===el("kind"))el("category").value="";
    if(t===el("category")&&t.value)el("kind").value="world";
    refreshList();preview();
  };
  el("clear").onclick=()=>{opt.roots.clear();opt.omit.clear();opt.skip.clear();refreshList();preview()};
  el("reset").onclick=()=>{opt.omit.clear();opt.skip.clear();preview()};
  el("close").onclick=()=>{if(!controller)dialog.close()};
  dialog.oncancel=e=>{if(controller){e.preventDefault();controller.abort()}};
  dialog.onclose=()=>{thumbs.disconnect();dialog.remove()};
  el("cancel").onclick=()=>controller?.abort();
  el("start").onclick=async()=>{
    if(controller||!current.records.length)return;
    const status=el("status"),format=el("format").value;
    const guard=()=>{if(WL.cur!==project||source!==S)throw Error("作品が更新されました。画面を開き直してください。")};
    controller=new AbortController();
    const {signal}=controller;
    el("start").disabled=el("close").disabled=el("form").disabled=el("format").disabled=true;
    el("cancel").hidden=false;
    try{
      guard();
      if(format==="テキストコピー"){
        await navigator.clipboard.writeText(rpText(current,false));status.textContent="コピーしました。";return;
      }
      let blob,errors=current.manifest.取得不能;
      if(format==="ZIP"){
        const result=await rpArchive(current,signal,(n,total,name)=>{
          guard();status.textContent="画像を収録中　"+n+" / "+total+"　"+name;
        });
        blob=result.blob;errors=result.manifest.取得不能;
      }else{
        const json=format==="JSON";
        blob=new Blob([json?JSON.stringify({manifest:current.manifest,資料:current.records},null,2):rpText(current,format==="Markdown")],{type:json?"application/json":"text/plain;charset=utf-8"});
      }
      guard();signal.throwIfAborted();
      const ext={ZIP:"zip",Markdown:"md",JSON:"json",テキスト:"txt"}[format];
      wcDownload(blob,"参考資料_"+opt.purpose+"."+ext);
      status.textContent=errors.length?"取得できた分を出力しました。\n"+errors.join("\n"):"出力しました。";
      if(errors.length)el("start").textContent="再試行";
    }catch(err){
      status.textContent=signal.aborted?"中止しました。":"出力失敗　"+err.message;
      el("start").textContent="再試行";
    }finally{
      controller=null;el("cancel").hidden=true;
      el("start").disabled=el("close").disabled=el("form").disabled=el("format").disabled=false;
    }
  };
  document.body.append(dialog);refreshList();preview();dialog.showModal();
}


