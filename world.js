
"use strict";

// 初期分類は初回保存時に作品へ取り込み、以降は自由に編集できます。
const wcNames="政治・社会 地域・地理 都市・建築 信仰・祭祀 農業・水管理 交通・交易 食文化・炊事 衣服・織物 暮らし・生活用品 技術・生産".split(" ");
const wcData=()=>S.world||{version:1,cats:wcNames.map((name,i)=>({name,id:"root"+i,parent:""})),regions:[],entries:[]};
const wcStatus=["構想中","考証中","確定","保留"];
const wcKinds=["A 発掘・地形資料","B 歴史的推定","C 伝承・文献記録","D 創作設定"];
const wcDetails="素材 特徴 物語 詳細説明 寸法・規模 構造・機能 地域による違い 時期による変化 描写上の注意事項 採用しない表現・仕様 優先して参照する資料 未確定事項".split(" ");
const wcTabs=["基本情報","詳細設定","美術設定画像","関連情報","歴史考証","変更履歴"];
const wcFind=(list,id)=>list.find(x=>x.id===id);
const wcLive=w=>w.entries.filter(x=>!x.deleted);
const wcRefs=()=>[...S.refs,...(SRD?.refs||[])].flatMap(g=>g.items);
const wcDate=t=>t?new Date(t).toLocaleString("ja-JP"):"未保存";
const wcBtn=(act,label,id="",on=false)=>`<button type="button" class="${on?"":"sec"} sm" data-wc="${act}" data-key="${esc(id)}">${esc(label)}</button>`;
const wcPairs=a=>a.map(v=>[v,v]);
const wcLabels=a=>a.map(x=>[x.id,x.name||x.title||"（無題）"]);
const wcOptions=(a,v,empty)=>(empty?`<option value="">${esc(empty)}</option>`:"")+a.map(([id,name])=>`<option value="${esc(id)}" ${id===v?"selected":""}>${esc(name)}</option>`).join("");
const wcSelect=(k,label,a,v,empty)=>`<label class="f"><span>${label}</span><select data-field="${k}">${wcOptions(a,v,empty)}</select></label>`;
const wcField=(k,label,v,long=false)=>`<label class="f"><span>${label}</span>${long?`<textarea rows="3" data-field="${k}">${esc(v)}</textarea>`:`<input data-field="${k}" value="${esc(v)}">`}</label>`;
const wcChecks=(k,label,a,v)=>`<fieldset><legend>${label}</legend><div class="wc-check">${a.map(([id,name])=>`<label><input type="checkbox" data-set="${k}" value="${esc(id)}" ${v.includes(id)?"checked":""}> ${esc(name)}</label>`).join("")||"未登録"}</div></fieldset>`;
const wcPeople=()=>S.chars.map(c=>[c.id,(c.name||"（名前なし）")+(c.alias?" ／ "+c.alias:"")]);
const wcScenes=()=>S.scenes.map(s=>[s.id,sceneName(s)]);
const wcGroups=()=>({
  people:["人物",wcPeople()], scenes:["箱書き",wcScenes()], refs:["武具・小道具・参考資料",wcLabels(wcRefs())],
  pairs:["人物関係",S.relationships.map(r=>[r.id,[r.aId,r.bId].map(id=>wcFind(S.chars,id)?.name||"未設定").join(" ↔ ")])]
});
const wcRegions=x=>[...new Set([...x.regions,...x.variants.map(v=>v.region).filter(Boolean)])];
const wcBoxes=x=>[...new Set([...x.scenes,...x.variants.map(v=>v.scene).filter(Boolean)])];
const wcCover=x=>wcFind(x.images,x.primary)||x.images.find(i=>i.state==="採用")||x.images[0];
const wcThumb=i=>i?`<img loading="lazy" data-thumb="${esc(i.id)}" alt="${esc(i.title)}">`:"";
const wcKey=()=>"world.open."+WL.cur;
let wcProject,wcMode,wcFilter,wcOpen,wcSearchOpen,wcTrash,wcDialog,wcDraft,wcModel,wcBase,wcSource,wcPage,wcDirty,wcBusy;


/** 親を順にたどり、同じ分類を二度通らないようにします。 */
function wcPath(w,id){
  const a=[];
  for(let c=wcFind(w.cats,id);c&&!a.includes(c);c=wcFind(w.cats,c.parent))a.unshift(c);
  return a;
}


const wcTrail=(w,id)=>wcPath(w,id).map(c=>c.name).join(" › ");
const wcCats=w=>w.cats.map(c=>[c.id,wcTrail(w,c.id)+(c.hidden?"（非表示）":"")]);


/** ブラウザーが設定保存を制限していても作品の保存は続けます。 */
function wcRemember(){
  try{localStorage.setItem(wcKey(),JSON.stringify([...wcOpen]))}
  catch{setStat("分類の開閉状態を端末に保存できませんでした。")}
}


/** 作品ごとのツリーの開閉状態だけを端末に残します。 */
function wcView(){
  if(wcProject!==WL.cur){
    wcProject=WL.cur;wcMode="階層";wcFilter={};wcSearchOpen=null;wcTrash=false;
    try{wcOpen=new Set(JSON.parse(localStorage.getItem(wcKey())||"[]"))}catch{wcOpen=new Set()}
  }
  const w=wcData(),f=wcFilter;
  if(w.version!==1)return "新しい版のアプリで開いてください。";
  const pick=(k,l,a)=>wcSelect(k,l,a,f[k],"すべて");
  return `<section class="wc card"><div class="bar sb"><h3>世界観・文化設定</h3>${wcBtn("new","＋ 設定を追加","",true)}${wcBtn("manage","分類・地域の管理")}</div>
  <div class="bar">${["階層","リスト","ギャラリー"].map(m=>wcBtn("mode",m,m,!wcTrash&&wcMode===m)).join("")}${wcBtn("trash",wcTrash?"一覧に戻る":"ごみ箱")}</div>
  <details ${Object.values(f).some(Boolean)?"open":""}><summary>検索・絞り込み</summary><div class="wc-grid">
  ${wcField("q","設定名・概要・詳細",f.q)+wcField("tag","タグ",f.tag)+wcField("time","年代・物語内の時期",f.time)+
  pick("cat","分類",wcCats(w))+pick("region","地域",wcLabels(w.regions))+pick("status","設定状態",wcPairs(wcStatus))+pick("kind","根拠区分",wcPairs(wcKinds))+
  pick("person","関連人物",wcPeople())+pick("scene","関連箱書き",wcScenes())+["画像","参考資料"].map((l,i)=>pick("has"+i,l,wcPairs(["あり","なし"]))).join("")}
  </div><div class="bar">${wcBtn("search","検索","",true)}${wcBtn("clear","条件を解除")}</div></details>
  <div id="wc-list">${wcResults(w)}</div></section>`;
}


/** 多重所属でも同じ親の件数に一度だけ加算します。 */
function wcResults(w){
  const f=wcFilter,search=Object.values(f).some(Boolean);
  const paths=new Map(w.cats.map(c=>[c.id,wcPath(w,c.id)]));
  const has=(a,b)=>!b||a.join(" ").toLowerCase().includes(b.toLowerCase());
  const rows=w.entries.filter(x=>!!x.deleted===wcTrash&&
    has([x.title,x.summary,...wcDetails.map(k=>x[k])],f.q)&&has([x.tags],f.tag)&&
    has([x.period,x.era,...x.variants.flatMap(v=>[v.era,v.period,wcFind(S.scenes,v.scene)?.title])],f.time)&&
    (!f.cat||x.cats.some(id=>paths.get(id)?.some(c=>c.id===f.cat)))&&
    (!f.region||wcRegions(x).includes(f.region))&&(!f.status||x.status===f.status)&&
    (!f.kind||x.evidence.some(e=>e.kind===f.kind))&&(!f.person||x.people.includes(f.person))&&
    (!f.scene||wcBoxes(x).includes(f.scene))&&[x.images.length,x.evidence.length+x.refs.length].every((n,i)=>!f["has"+i]||f["has"+i]===(n?"あり":"なし")));
  const row=(x,i=wcCover(x))=>`<article class="wc-row">${wcThumb(i)}<div>${wcBtn(wcTrash?"restore":"edit",(wcTrash?"復元：":"")+x.title,x.id)}
    ${i?`<div>${esc(i.title)} · ${esc(i.state)}</div>`:""}<small>${esc(x.cats.map(id=>wcTrail(w,id)).join(" ／ "))}<br>${esc(wcRegions(x).map(id=>wcFind(w.regions,id)?.name).join("、"))}　${esc(x.status)}　${wcDate(x.updated)}</small></div></article>`;
  const count=`<p class="hint">${rows.length}件${search?"（絞り込み中）":""}</p>`;
  if(wcTrash||wcMode==="リスト")return count+rows.map(x=>row(x)).join("");
  if(wcMode==="ギャラリー")return count+`<div class="wc-grid wc-gallery">${rows.flatMap(x=>x.images.map(i=>row(x,i))).join("")}</div>`;
  const counts=new Map(),items=new Map();
  for(const x of rows){
    const parents=new Set();
    for(const id of x.cats){
      if(!items.has(id))items.set(id,[]);
      items.get(id).push(x);
      paths.get(id)?.forEach(c=>parents.add(c.id));
    }
    parents.forEach(id=>counts.set(id,(counts.get(id)||0)+1));
  }
  if(search&&!wcSearchOpen)wcSearchOpen=new Set(counts.keys());
  const open=search?wcSearchOpen:wcOpen;
  const branch=parent=>w.cats.filter(c=>c.parent===parent&&(search?counts.has(c.id):!c.hidden)).map(c=>
    `<div class="wc-branch">${wcBtn("toggle",(open.has(c.id)?"▼ ":"▶ ")+c.name+"（"+(counts.get(c.id)||0)+"）",c.id)}
    ${open.has(c.id)?branch(c.id)+(items.get(c.id)||[]).map(x=>row(x)).join(""):""}</div>`).join("");
  return count+`<div class="bar">${wcBtn("expand","すべて展開")}${wcBtn("collapse","すべて閉じる")}</div>`+branch("");
}


/** ダイアログを閉じるまで編集内容を作品本体から分離します。 */
function wcModal(html){
  if(!wcDialog){
    wcDialog=document.createElement("dialog");
    wcDialog.className="wc";
    document.body.append(wcDialog);
    wcDialog.oncancel=e=>{e.preventDefault();wcClose()};
    wcDialog.oninput=e=>{if(!e.target.closest("[data-part],#wc-format,#wc-share"))wcDirty=true};
    wcDialog.showModal();
  }
  wcDialog.innerHTML=html+`<footer class="bar">${wcBtn("close","閉じる")}${wcBtn("commit","保存","",true)}<span role="status"></span></footer>`;
  wcDialog.scrollTop=0;
  wcObserve();
}


/** 保存前の入力を破棄する場合だけ確認します。 */
function wcClose(force=false){
  if(wcBusy||(!force&&wcDirty&&!confirm("保存していない変更を破棄しますか？")))return false;
  wcDialog?.close();wcDialog?.remove();wcDialog=null;wcDirty=false;wcDraft=null;wcModel=null;
  return true;
}


/** 分類削除で設定を巻き込まないよう移動先を明示します。 */
function wcManage(){
  const w=wcModel;
  wcModal(`<h3>分類・地域の管理</h3>${wcBtn("addCat","＋ 分類")}${wcBtn("addRegion","＋ 地域")}
    ${["regions","cats"].map(k=>`<h4>${k==="regions"?"地域":"分類"}</h4>`+w[k].map((c,i)=>{
      const targets=w.cats.filter(t=>!wcPath(w,t.id).includes(c));
      return `<div class="wc-grid wc-master" data-master="${k}" data-index="${i}">${wcField("name","名称",c.name)}
      ${k==="cats"?wcSelect("parent","親分類",wcLabels(targets),c.parent,"大分類")+`<label><input type="checkbox" ${c.hidden?"checked":""}>非表示</label>
      ${wcSelect("destination","削除時の移動先",wcLabels(targets),"","選択してください")}`:""}
      <div class="bar">${wcBtn("up","↑",c.id)}${wcBtn("down","↓",c.id)}${wcBtn("remove","削除",c.id)}</div></div>`;
    }).join("")).join("")}`);
}


/** 複数の親を同時に変更した場合も循環を検出します。 */
function wcReadMaster(){
  const next=structuredClone(wcModel);
  for(const el of wcDialog.querySelectorAll("[data-master]")){
    const c=next[el.dataset.master][el.dataset.index];
    c.name=el.querySelector("input").value.trim();
    if("parent" in c){
      c.parent=el.querySelector("select").value;
      c.hidden=el.querySelector("[type=checkbox]").checked;
    }
  }
  if(next.cats.some(c=>wcPath(next,c.parent).includes(c)))throw Error("自分自身や下位分類を親に指定できません。");
  wcModel=next;
}


/** 一覧の範囲内で隣の項目と入れ替えます。 */
function wcMove(list,i,delta){
  if(i+delta>=0&&i+delta<list.length)list.splice(i+delta,0,...list.splice(i,1));
}


/** 削除対象を参照する子分類と設定を指定先へ移動します。 */
function wcMasterAction(action,id,b){
  wcReadMaster();
  wcDirty=true;
  if(action==="addCat")wcModel.cats.unshift({id:uid(),name:"",parent:""});
  else if(action==="addRegion")wcModel.regions.unshift({id:uid(),name:""});
  else {
    const el=b.closest("[data-master]"),k=el.dataset.master,list=wcModel[k],i=+el.dataset.index;
    if(action!=="remove")wcMove(list,i,action==="up"?-1:1);
    else {
      if(k==="regions"&&wcModel.entries.some(x=>wcRegions(x).includes(id)))throw Error("使用中の地域です。先に設定から外してください。");
      const to=el.querySelector("[data-field=destination]")?.value;
      if(k==="cats"){
        if(!to||wcPath(wcModel,to).includes(list[i]))throw Error("移動先に別の分類を指定してください。");
        for(const c of list)if(c.parent===id)c.parent=to;
        for(const x of wcModel.entries)if(x.cats.includes(id)){
          const before=structuredClone(x);
          x.cats=[...new Set(x.cats.map(v=>v===id?to:v))];
          wcRevise(x,before,"分類削除による移動");
        }
      }
      list.splice(i,1);
    }
  }
  wcManage();
}


/** 変更前の内容を一度だけ記録し、復元も新しい版として扱います。 */
function wcRevise(x,old,reason){
  const now=Date.now();
  if(old){
    const {history,...before}=old;
    x.history.push({time:now,reason,before});
  }
  x.created ||= now;
  x.updated=now;
  x.revision=x.history.length+1;
}


/** 新規と既存の設定を同じ画面で編集します。 */
function wcStart(x){
  wcBase=JSON.stringify(S.world);
  wcSource=S;
  if(wcProject!==WL.cur)wcView();
  wcPage=0;
  wcDraft=x?structuredClone(x):{id:uid(),title:"",summary:"",status:wcStatus[0],cats:[],regions:[],people:[],scenes:[],pairs:[],refs:[],links:[],images:[],variants:[],evidence:[],history:[]};
  wcEditor();
}


/** 各資料、時期、画像の入力欄を同じ規則で読み書きします。 */
function wcRows(k,label,content){
  return wcDraft[k].map((v,i)=>`<section class="card" data-list="${k}" data-index="${i}">
    <div class="bar sb"><b>${label} ${i+1}</b>${wcBtn("up","↑")}${wcBtn("down","↓")}${wcBtn("remove","外す")}</div>${content(v,i)}</section>`).join("")+
    (k==="images"?"":wcBtn("append","＋ "+label,k));
}


/** タブを移る前に、表示中の入力を下書きに戻します。 */
function wcRead(){
  const target=el=>{
    const row=el.closest("[data-list]");
    return row?wcDraft[row.dataset.list][row.dataset.index]:wcDraft;
  };
  for(const el of wcDialog.querySelectorAll("[data-field]"))target(el)[el.dataset.field]=el.value;
  for(const el of wcDialog.querySelectorAll("[data-set]")){
    const obj=target(el),k=el.dataset.set;
    obj[k]=obj[k].filter(id=>id!==el.value);
    if(el.checked)obj[k].push(el.value);
  }
}


/** 画像本体は共有し、タイトル・採用状態は設定ごとに保持します。 */
function wcArt(x){
  const types=new Set("全景 配置図 平面図 構造図 内部景観 美術設定資料 考証図 現地写真 参考画像".split(" "));
  const shared=new Map();
  for(const owner of [...S.chars,...wcRefs(),...wcLive(wcData())]){
    for(const i of owner.images||owner.imgs?.map(id=>({id,title:owner.imgTitles?.[id]}))||[]){
      if(i.type)types.add(i.type);
      if(!wcFind(x.images,i.id))shared.set(i.id,(owner.name||owner.title)+" ／ "+(i.title||i.id));
    }
  }
  return `<p>確定した創作設定 → 採用済み基準資料・詳細配置図 → 共通仕様 → 個別画像の順に参照します。</p>
    <input type="file" id="wc-files" accept="image/png,image/jpeg,image/webp,image/gif" multiple>
    <div class="bar"><select id="wc-share">${wcOptions([...shared],"","既存画像を選択")}</select>${wcBtn("share","共通参照を追加")}</div>
    <datalist id="wc-types">${wcOptions(wcPairs([...types]))}</datalist>`+
    wcRows("images","画像",i=>`${wcThumb(i)}<div class="bar">${wcBtn("primary",x.primary===i.id?"★ 代表画像":"代表に指定",i.id)}${wcBtn("original","原本を表示",i.id)}${wcBtn("download","原本を保存",i.id)}</div>
      ${wcField("title","画像タイトル",i.title)+wcField("note","説明・注意事項",i.note,true)}
      <label class="f">種類（自由入力）<input data-field="type" list="wc-types" value="${esc(i.type)}"></label>
      ${wcSelect("state","採用状態",wcPairs(["候補","採用","旧版"]),i.state)+wcSelect("previous","改訂前の画像",wcLabels(x.images.filter(j=>j!==i)),i.previous,"なし")}`);
}


/** 人物や箱書きは名前が変わっても追跡できるようIDで選びます。 */
function wcRelations(x,w){
  const incoming=wcLive(w).filter(t=>t.links.includes(x.id));
  const destinations=Object.entries(wcGroups()).flatMap(([k,[label,a]])=>a.filter(([id])=>(k==="scenes"?wcBoxes(x):x[k]).includes(id)).map(([id,name])=>wcBtn("visit",label+"："+name,k+"."+id)));
  for(const y of wcLive(w))if(x.links.includes(y.id))destinations.push(wcBtn("jump",y.title,y.id));
  return '<div class="bar">'+destinations.join("")+'</div>'+Object.entries(wcGroups()).map(([k,[label,a]])=>wcChecks(k,label,a,x[k])).join("")+
    wcChecks("links","他の世界観・文化設定",wcLabels(wcLive(w).filter(y=>y.id!==x.id&&!incoming.includes(y))),x.links)+
    incoming.map(y=>wcBtn("jump","参照元："+y.title,y.id)).join("")+
    `<h4>地域差・時期による変化</h4>`+wcRows("variants","地域・時期",v=>
      wcSelect("region","地域",wcLabels(w.regions),v.region,"共通")+wcField("era","歴史上の年代",v.era)+wcField("period","物語内の時期・出来事",v.period)+
      wcSelect("scene","基準となる箱書き",wcScenes(),v.scene,"未確定")+wcField("text","説明",v.text,true)+wcChecks("images","画像・配置図",wcLabels(x.images),v.images));
}


/** 作品での採用と、資料の確認状況を分けます。 */
function wcEvidence(){
  return "<p>作品内の確定と、史実の確認は別に記録します。</p>"+wcRows("evidence","根拠資料",v=>
    wcField("資料名","資料名",v.資料名)+wcSelect("kind","根拠区分",wcPairs(wcKinds),v.kind,"未分類")+
    wcSelect("check","確認状況",wcPairs(["未確認","一部確認","確認済み"]),v.check)+
    "資料ID 発行機関・著者 発行年 原典URL ファイル参照情報 該当ページ 図番号 確認日 資料の要点 考証内容 創作設定との関係 継続調査項目".split(" ").map((k,i)=>wcField(k,k,v[k],i>=8)).join(""));
}


/** 変更を日本語の項目名で表示します。 */
function wcHistory(x){
  const labels={title:"設定名",status:"設定状態",summary:"概要",cats:"分類",regions:"地域",period:"物語内の時期",era:"年代",images:"美術設定画像",variants:"地域・時期",people:"人物",scenes:"箱書き",refs:"資料",pairs:"人物関係",links:"関連設定",evidence:"考証",primary:"代表画像",tags:"タグ",deleted:"削除日時"};
  return x.history.map(({before,time,reason},i)=>{
    const after=x.history[i+1]?.before||x;
    const keys=new Set([...Object.keys(before),...Object.keys(after)]);
    const changes=[...keys].filter(k=>!["history","updated","revision"].includes(k)&&JSON.stringify(before[k])!==JSON.stringify(after[k]));
    return `<details><summary>${wcDate(time)}　${esc(reason||"変更")}（第${i+2}版）</summary>${changes.map(k=>`<p>${esc(labels[k]||k)}</p><pre>${esc(JSON.stringify(before[k],null,2))} → ${esc(JSON.stringify(after[k],null,2))}</pre>`).join("")}${wcBtn("revert","変更前を読み込む",i)}</details>`;
  }).reverse().join("")||"過去の変更はありません。";
}


/** 選択中のタブだけを描画して画像の読み込みを抑えます。 */
function wcEditor(){
  const x=wcDraft,w=wcData();
  const body=[
    ()=>`${wcThumb(wcCover(x))}${wcField("title","設定名 ＊",x.title)+wcChecks("cats","分類 ＊",wcCats(w),x.cats)+
      wcSelect("status","作品内の設定状態 ＊",wcPairs(wcStatus),x.status)+wcField("summary","概要 ＊",x.summary,true)+
      wcChecks("regions","地域",wcLabels(w.regions),x.regions)+wcField("era","歴史上の年代",x.era)+wcField("period","物語内の時期",x.period)+wcField("tags","タグ",x.tags)}
      <p class="hint">作成 ${wcDate(x.created)} ／ 更新 ${wcDate(x.updated)}</p>${wcOutputPanel(x)}`,
    ()=>wcDetails.map(k=>wcField(k,k,x[k],true)).join(""),
    ()=>wcArt(x),()=>wcRelations(x,w),wcEvidence,()=>wcHistory(x)
  ];
  wcModal(`<h3>${esc(x.title)||"新規設定"}</h3><div class="bar">${wcTabs.map((t,i)=>wcBtn("page",t,i,i===wcPage)).join("")}</div>
    ${body[wcPage]()}${wcField("reason","改訂理由（任意）",x.reason)}
    ${x.created?wcBtn("duplicate","複製して編集")+wcBtn("delete","ごみ箱へ"):""}`);
}


/** 同期や作品切替が割り込んだ場合は古い編集内容で置換しません。 */
function wcGuard(){
  if(wcSource!==S||wcProject!==WL.cur||JSON.stringify(S.world)!==wcBase)throw Error("作品が更新されました。編集内容を控えてから開き直してください。");
}


/** 通常の保存と同期を予約し、端末保存もすぐに開始します。 */
function wcSave(w){
  wcGuard();
  S.world=w;
  wcClean();
  save();persist();
  wcClose(true);render();
}


/** 必須項目を確認し、以前の版を残して保存します。 */
function wcCommit(action){
  wcGuard();
  if(wcModel){
    wcReadMaster();
    if([...wcModel.cats,...wcModel.regions].some(c=>!c.name))throw Error("名称を入力してください。");
    return wcSave(wcModel);
  }
  const w=wcData(),old=wcFind(w.entries,wcDraft.id);
  let x=wcDraft;
  if(action!=="delete"&&(!x.title.trim()||!x.summary.trim()||!x.cats.length||!x.status))throw Error("基本情報の設定名・分類・概要・設定状態を入力してください。");
  if(x.cats.some(id=>!wcFind(w.cats,id)))throw Error("削除された分類があります。現在の分類を選び直してください。");
  if(action==="delete"){
    if(!confirm("保存済みの設定をごみ箱へ移しますか？ 未保存の編集は破棄します。"))return;
    x={...structuredClone(old),deleted:Date.now(),reason:"ごみ箱へ移動"};
  }
  const reason=x.reason;delete x.reason;
  if(old&&JSON.stringify(old)===JSON.stringify(x)&&!reason)return wcClose(true);
  wcRevise(x,old,reason);
  const next={...w,entries:old?w.entries.map(y=>y===old?x:y):[...w.entries,x]};
  if(!old&&wcOpen){
    for(const id of x.cats)for(const c of wcPath(w,id))wcOpen.add(c.id);
    wcRemember();
  }
  wcSave(next);
}


/** 現在の版と過去の版を一緒に走査し、復元に必要な原本を保護します。 */
function wcImageIds(d,map){
  const ids=new Set();
  const convert=id=>map?.get(id)||id;
  for(const x of d.world?.entries||[])for(const v of [x,...x.history.map(h=>h.before)]){
    for(const i of v.images){
      ids.add(i.id);
      if(map){
        i.id=convert(i.id);
        if(i.previous)i.previous=convert(i.previous);
      }
    }
    if(map){
      if(v.primary)v.primary=convert(v.primary);
      for(const a of v.variants)a.images=a.images.map(convert);
    }
  }
  return [...ids];
}


/** 端末にない原本は必要になった時だけ既存の同期先から取得します。 */
async function wcOriginal(id){
  let src=IMG[id]||await kvGet("I:"+id);
  if(!src&&ST.cfg){
    const r=await call({op:"imgget",iid:id});
    if(r.ok&&r.data){
      src=r.data;
      ST.up[id]=1;stSave();
      if(!ST.nk)await kvSet("I:"+id,src);
    }
  }
  if(!src)throw Error("画像を取得できません。接続を確認して再試行してください。");
  return src;
}


/** 縮小した表示用画像を作り、元ファイルには手を加えません。 */
async function wcSmall(src){
  const image=new Image();
  image.src=src;
  await image.decode();
  const canvas=document.createElement("canvas"),ratio=Math.min(1,300/Math.max(image.width,image.height));
  canvas.width=Math.max(1,Math.round(image.width*ratio));
  canvas.height=Math.max(1,Math.round(image.height*ratio));
  canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
  return canvas.toDataURL("image/webp",0.8);
}


// 画面に近い画像だけを順番に処理し、原本の同時展開を避けます。
let wcQueue=Promise.resolve();
const wcObserver=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){
    const el=entry.target,id=el.dataset.thumb;
    wcObserver.unobserve(el);
    wcQueue=wcQueue.then(async()=>{
      if(!el.isConnected)return;
      const cached=await kvGet("T:"+id);
      el.src=cached||await wcSmall(await wcOriginal(id));
      if(!cached&&!ST.nk)await kvSet("T:"+id,el.src);
    }).catch(()=>el.alt="読込失敗・再表示で再試行");
  }
},{rootMargin:"160px"});


/** 再描画後の画像を遅延読み込みの対象にします。 */
function wcObserve(){
  wcObserver.disconnect();
  document.querySelectorAll("[data-thumb]:not([src])").forEach(el=>wcObserver.observe(el));
}


/** 現在処理しているファイルの番号を表示します。 */
function wcProgress(text){
  wcDialog.querySelector("[role=status]").textContent=text;
}


/** 選択した原本を一枚ずつ端末に記録します。 */
async function wcFiles(files){
  wcRead();
  for(const [n,file] of [...files].entries()){
    wcProgress(`画像を保存中 ${n+1}/${files.length}`);
    if(!/^image\/(png|jpeg|webp|gif)$/.test(file.type))throw Error("PNG・JPEG・WebP・GIFを選んでください。");
    const src=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(file);
    });
    const id=newId(),small=await wcSmall(src);
    await kvSet("I:"+id,src);
    if(!ST.nk)await kvSet("T:"+id,small);
    wcDraft.images.push({id,title:file.name,state:"候補"});
    wcDirty=true;
  }
  wcEditor();
}


/** 出力が始まった後で一時的なダウンロード先を解放します。 */
function wcDownload(blob,name){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}


/** 既存画面には関連する設定を逆引きして表示します。 */
function wcBacklinks(main){
  wcObserve();
  if(S.world?.version!==1||!["chars","scenes","refs"].includes(tab))return;
  const {cur,ii}=tab==="refs"?refSel():{};
  const id=tab==="chars"?S.chars[selChar()]?.id:tab==="scenes"?SEL.scene:cur?.g.items[ii]?.id;
  if(!id)return;
  const a=wcLive(S.world).filter(x=>tab==="chars"?x.people.includes(id)||(SEL.relationship&&x.pairs.includes(SEL.relationship)):
    tab==="scenes"?wcBoxes(x).includes(id):x.refs.includes(id));
  if(a.length)(main.querySelector(".detail")||main).insertAdjacentHTML("beforeend",`<section class="card wc"><h4>関連する世界観・文化設定</h4>${a.map(x=>wcBtn("edit",x.title,x.id)).join("")}</section>`);
}


/** 削除済みの関連先を現在の版から外し、履歴には元の情報を残します。 */
function wcClean(){
  if(S.world?.version!==1||!S.world.entries.length)return;
  const valid={people:S.chars,scenes:S.scenes,pairs:S.relationships,refs:wcRefs(),links:S.world.entries,regions:S.world.regions};
  const sets=Object.fromEntries(Object.entries(valid).map(([k,list])=>[k,new Set(list.map(v=>v.id))]));
  for(const x of S.world.entries){
    for(const [k,set] of Object.entries(sets)){
      if(k==="refs"&&curSid()&&!SRD)continue;
      if(x[k].some(id=>!set.has(id)))x[k]=x[k].filter(id=>set.has(id));
    }
    for(const v of x.variants){
      if(v.scene&&!sets.scenes.has(v.scene))v.scene="";
      if(v.region&&!sets.regions.has(v.region))v.region="";
    }
  }
}


/** 一覧の操作とダイアログ内の操作を分けて扱います。 */
function wcListAction(act,id){
  const w=wcData();
  if(act==="edit"||act==="new")return wcStart(wcFind(w.entries,id));
  if(act==="manage"){
    wcSource=S;wcBase=JSON.stringify(S.world);
    wcModel=structuredClone(w);return wcManage();
  }
  if(act==="restore"){
    if(!confirm("この設定を復元しますか？"))return;
    const x=wcFind(w.entries,id),before=structuredClone(x);
    wcTrash=false;delete x.deleted;wcRevise(x,before,"ごみ箱から復元");save();persist();render();return;
  }
  if(act==="search"||act==="clear"){
    wcFilter=act==="clear"?{}:Object.fromEntries([...document.querySelectorAll("#main .wc [data-field]")].map(el=>[el.dataset.field,el.value.trim()]));
    wcSearchOpen=null;
  }else if(act==="trash")wcTrash=!wcTrash;
  else if(act==="mode"){wcMode=id;wcTrash=false}
  else{
    const set=wcSearchOpen||wcOpen;
    if(act==="toggle")set.has(id)?set.delete(id):set.add(id);
    if(act==="collapse")set.clear();
    if(act==="expand")w.cats.forEach(c=>set.add(c.id));
    if(set===wcOpen)localStorage.setItem(wcKey(),JSON.stringify([...set]));
    byId("wc-list").innerHTML=wcResults(w);wcObserve();return;
  }
  render();
}


/** 操作に対応する編集処理を実行します。 */
async function wcAction(b){
  const {wc:act,key:id}=b.dataset;
  if(act==="close")return wcClose();
  if(!wcDialog)return wcListAction(act,id);
  wcGuard();
  if(wcModel)return act==="commit"?wcCommit(act):wcMasterAction(act,id,b);
  wcRead();
  const x=wcDraft;
  if(act==="commit"||act==="delete")return wcCommit(act);
  if(act==="visit"){
    const [kind,target]=id.split(".");
    if(!wcClose())return;
    if(kind==="scenes"){
      tab="scenes";SEL.scenePart="";SEL.scene=target;
    }else if(kind==="refs"){
      tab="refs";
      for(const sc of ["w","s"])for(const [gi,g] of (sc==="w"?S.refs:SRD?.refs||[]).entries()){
        const ii=g.items.findIndex(t=>t.id===target);
        if(ii>=0)SEL.r={sc,gi,ii};
      }
    }else{
      tab="chars";SEL.cg=-1;
      SEL.relationship=kind==="pairs"?target:null;
      SEL.chars=S.chars.findIndex(c=>c.id===(kind==="pairs"?wcFind(S.relationships,target)?.aId:target));
    }
    render();return;
  }
  if(act==="jump")return wcClose()&&wcStart(wcFind(wcData().entries,id));
  if(act==="bundle")return rpOpen("world:"+x.id,x);
  if(act==="export")return wcOutput(x);
  if(act==="original"||act==="download"){
    const src=await wcOriginal(id);
    if(act==="download")return wcDownload(await (await fetch(src)).blob(),wcFind(x.images,id).title||id);
    const img=document.createElement("img");img.className="wc-full";img.src=src;
    b.closest(".card").append(img);return;
  }
  if(act==="page")wcPage=+id;
  else{
    wcDirty=true;
    if(act==="append")x[id].push({id:uid(),...(id==="variants"?{images:[]}:{check:"未確認"})});
    if(act==="primary")x.primary=id;
    if(act==="share"){
      const el=byId("wc-share");
      if(!el.value||wcFind(x.images,el.value))return;
      x.images.push({id:el.value,title:el.selectedOptions[0].textContent.split(" ／ ").slice(1).join(" ／ "),state:"候補"});
    }
    if(act==="duplicate"){
      Object.assign(x,{id:uid(),history:[],created:null,updated:null,title:x.title+"（複製）",reason:""});
      wcPage=0;
    }
    if(act==="revert"){
      if(!confirm("変更前を読み込みますか？ 保存すると新しい改訂になります。"))return;
      wcDraft={...structuredClone(x.history[id].before),history:x.history,reason:`第${+id+1}版を復元`};
      delete wcDraft.deleted;
      wcDraft.cats=wcDraft.cats.filter(k=>wcFind(wcData().cats,k));
      wcPage=0;
    }
    const row=b.closest("[data-list]");
    if(row){
      const k=row.dataset.list,list=x[k],i=+row.dataset.index;
      if(act==="remove"){
        const old=list[i].id;
        const others=wcImageUsers(old,x.id);
        if(!confirm((k==="images"?"他の参照先："+(others.join("、")||"なし")+"\n":"")+"この項目を外しますか？"))return;
        list.splice(i,1);
        if(k==="images"){
          if(x.primary===old)x.primary="";
          for(const v of x.variants)v.images=v.images.filter(key=>key!==old);
          for(const j of list)if(j.previous===old)j.previous="";
        }
      }else if(act==="up"||act==="down")wcMove(list,i,act==="up"?-1:1);
    }
  }
  wcEditor();
}


/** 画像処理が終わるまで別の保存・画面遷移を受け付けません。 */
async function wcRun(task){
  if(wcBusy)return;
  try{
    const result=task();
    if(result instanceof Promise){
      wcBusy=true;
      if(wcDialog)wcDialog.inert=true;
      await result;
    }
  }catch(e){alert("処理できませんでした。"+e.message)}
  finally{wcBusy=false;if(wcDialog){wcDialog.inert=false;wcProgress("")}}
}


document.addEventListener("click",e=>{
  const b=e.target.closest("[data-wc]");
  if(b)wcRun(()=>wcAction(b));
});
document.addEventListener("change",e=>{
  if(e.target.id==="wc-files")wcRun(()=>wcFiles(e.target.files));
});
window.addEventListener("beforeunload",e=>{
  if(wcDirty||wcBusy){e.preventDefault();e.returnValue=""}
});
VIEWS.world=wcView;



/** 設定のほか、人物や資料から同じ原本を参照している場合も知らせます。 */
function wcImageUsers(id,except){
  const users=wcData().entries.filter(x=>x.id!==except&&wcFind(x.images,id)).map(x=>x.title);
  return users.concat([...S.chars,...wcRefs()].filter(x=>x.imgs?.includes(id)).map(x=>x.name||x.title));
}


/** 既存画面で画像を外す前に世界観からの参照を通知します。 */
function wcConfirmImage(id){
  const users=wcData().entries.filter(x=>wcFind(x.images,id)).map(x=>x.title);
  return !users.length||confirm("世界観・文化設定でも使用中です（"+users.join("、")+"）。原本を残し、この画面からだけ外しますか？");
}


