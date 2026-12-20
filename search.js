// 検索条件は端末保存や同期の対象にせず、画面を開いている間だけ保持します。
const searchKinds = {
  chars:"人物", relations:"人物関係", refs:"資料", shared:"共有資料", memo:"メモ",
  scenes:"箱書き", write:"本文", fs:"伏線", ov:"作品概要", plot:"構成"
};
const extraQueries = {write:"", fs:""};
const searchHistory = new Map();
let searchTimer;


/** 文字の位置を保つため、全角英数字と空白だけを半角にそろえます。 */
function searchForm(text) {
  return String(text ?? "").replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248))
    .replace(/　/g, " ").replace(/İ/g, "i").toLowerCase();
}


/** ORで分けた各グループ内では全語を必須にし、除外語は全体に適用します。 */
function parseSearch(raw) {
  const groups = [[]];
  const excluded = [];
  const tokens = searchForm(raw).replace(/＂/g, '"').match(/-?"[^"]*"?|[^\s"]+/g) || [];
  for (const token of tokens) {
    const group = groups.at(-1);
    if (token === "or") {
      if (group.length) groups.push([]);
      continue;
    }
    const negative = token.startsWith("-");
    const term = token.slice(negative ? 1 : 0).replace(/^"|"$/g, "");
    if (term.trim()) (negative ? excluded : group).push(term);
  }
  return {groups:groups.filter(g => g.length), excluded};
}


/**
 * 一つの項目を欄ごとに照合します。除外時はnull、一致時は抜粋用の位置を返します。
 * @param {Array} fields 同じ人物・場面などに属するテキスト
 * @param {object} query parseSearchで分解した条件
 */
function findTerms(fields, query) {
  if (!query.groups.length && !query.excluded.length) return [];
  const values = fields.map(searchForm);
  const has = term => values.some(value => value.includes(term));
  if (query.excluded.some(has)) return null;
  const terms = query.groups.filter(group => group.every(has)).flat();
  if (!terms.length && query.groups.length) return null;
  return [...new Set(terms)].map(term => {
    const field = values.findIndex(value => value.includes(term));
    return {field, start:values[field].indexOf(term), term};
  }).sort((a,b) => a.field - b.field || a.start - b.start);
}


/** 登場人物やキーアイテムのIDを表示名に変換するための索引を用意します。 */
function searchContext(work = S, series = SRD) {
  return {
    people:new Map(work.chars.map(c => [c.id,c.name])),
    scenes:new Map(work.scenes.map(s => [s.id,s.title])),
    items:new Map([...work.refs,...(series?.refs || [])].flatMap(g => g.items.map(it => [it.id,it.title])))
  };
}


/** 検索に使う欄を共通化し、内部IDや画像データは含めません。先頭は名前またはタイトルです。 */
function searchFields(kind, x, ctx) {
  switch (kind) {
    case "chars":
      return [...CF.map(([key]) => x[key]), x.grp, ...(x.extra || []).flatMap(e => [e.k,e.v]),
        ...(x.keyItems || []).map(id => ctx.items.get(id)), ...Object.values(x.imgTitles || {})];
    case "relations":
      return [[ctx.people.get(x.aId),ctx.people.get(x.bId)].join(" ↔ "), x.publicRelation,x.meeting,x.note,x.secret,x.foreshadow,
        ...(x.tags || []), ...(x.customTags || []), ...Object.values(x.directions || {}).flatMap(d => Object.values(d)),
        ...(x.sceneIds || []).map(id => ctx.scenes.get(id)),
        ...(x.turns || []).flatMap(t => [t.when,t.event,t.feelingA,t.feelingB,ctx.scenes.get(t.sceneId),...(t.tags || [])])];
    case "refs":
    case "shared":
      return [x.title, x.body, ...(x.texts || []).flatMap(t => [t.k,t.v])];
    case "memo":
      return [x.title,x.body,...(x.tags || [])];
    case "scenes":
      return [x.title,x.event,x.place,x.time,x.memo,x.role,x.chars,...Object.values(x.aims || {}),
        ...(x.cids || []).map(id => ctx.people.get(id))];
    case "write":
      return [x.text];
    case "fs":
      return [x.title,x.note,...[...(x.plant || []),...(x.pay || [])].map(id => ctx.scenes.get(id))];
  }
}


/** 一覧の描画ごとに一度だけ検索式を解析し、各行に同じ判定を使います。 */
function makeFilter(kind, raw) {
  if (!raw.trim()) return () => true;
  const query = parseSearch(raw);
  const ctx = ["chars","scenes","fs"].includes(kind) ? searchContext() : null;
  return item => !!findTerms(searchFields(kind,item,ctx),query);
}


/** タブの検索欄と件数表示を作成します。 */
function tabSearchBox(kind, query, hint) {
  return `<label class="f search-box"><span>${searchKinds[kind]}を検索</span>
    <input type="search" data-search="${kind}" value="${esc(query)}" placeholder="${hint}"></label>
    <p class="hint search-count" aria-live="polite"></p>`;
}


/** 件数には絞り込み結果だけを含め、階層を表示するための親箱は数えません。 */
function updateSearchCount() {
  const count = document.querySelector("#main .search-count");
  if (!count) return;
  const rows = {chars:S.chars, scenes:S.scenes, fs:S.fs};
  const queries = {chars:charQuery, refs:refQuery, scenes:SEL.sceneQuery, ...extraQueries};
  if (tab === "write") rows.write = smallsInOrder();
  if (tab === "refs") rows.refs = [...S.refs,...(SRD?.refs || [])].flatMap(g => g.items);
  if (!rows[tab]) return;
  const test = makeFilter(tab,queries[tab]);
  const n = rows[tab].filter(x => (tab !== "scenes" || !SEL.scenePart || String(scenePartOf(x)) === SEL.scenePart) && test(x)).length;
  count.textContent = "該当 " + n + "件／全" + rows[tab].length + "件";
}


/** 入力欄のフォーカスを維持したまま一覧のみ更新します。 */
function searchTab(kind, value) {
  if (kind === "memo") {
    MEMO_UI.query = value;
    memoRefreshList();
    return;
  }
  if (kind === "chars") charQuery = value;
  else if (kind === "refs") refQuery = value;
  else if (kind === "scenes") SEL.sceneQuery = value;
  else extraQueries[kind] = value;
  const views = {chars:charList, refs:refSide, scenes:sceneNavListHTML, write:writeList, fs:fsList};
  document.querySelector(".side .list").innerHTML = views[kind]();
  updateSearchCount();
}


/** 入力欄の中でも一致箇所が見えるよう、選択してからフォーカスします。 */
function selectPassage(hit) {
  const editor = document.querySelector(".write-editor");
  if (!editor || !hit) return;
  editor.setSelectionRange(hit.start,hit.start + hit.term.length);
  editor.focus({preventScroll:true});
  // 選択範囲だけを変更しても、長文では入力欄の内側がスクロールしない場合があります。
  // 同じ幅の複製で一致行までの高さを測り、元の本文と編集履歴には触れません。
  if (editor.scrollHeight > editor.clientHeight) {
    const measure = editor.cloneNode(false);
    measure.removeAttribute("data-tx");
    measure.setAttribute("aria-hidden","true");
    measure.style.cssText = "position:absolute;visibility:hidden;min-height:0;height:1px;overflow:hidden;box-sizing:content-box";
    const style = getComputedStyle(editor);
    measure.style.width = (editor.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) + "px";
    measure.value = editor.value.slice(0,hit.start + 1);
    editor.after(measure);
    editor.scrollTop = measure.scrollHeight - editor.clientHeight / 2;
    measure.remove();
  }
  editor.scrollIntoView({block:"center"});
}


/** 検索結果の移動先で、以前の絞り込みが選択を妨げないようにします。 */
function openSearchResult(kind, id, pos, first) {
  byId("finder").close();
  tab = kind;
  switch (kind) {
    case "chars":
    case "relations":
      tab = "chars";
      charQuery = "";
      const personId = kind === "relations" ? S.relationships.find(r => r.id === id)?.aId : null;
      Object.assign(SEL,{chars:kind === "chars" ? pos : S.chars.findIndex(c => c.id === personId), cg:-1,
        relationship:kind === "relations" ? id : null});
      break;
    case "refs":
    case "shared":
      tab = "refs";
      refQuery = "";
      SEL.r = pos;
      break;
    case "memo":
      Object.assign(MEMO_UI,{query:"",filterTags:[],selectedId:id});
      break;
    case "scenes":
      Object.assign(SEL,{scene:id,scenePart:"",sceneQuery:""});
      break;
    case "write":
      extraQueries.write = "";
      SEL.w = id;
      writeReading = false;
      break;
    case "fs":
      extraQueries.fs = "";
      SEL.f = id;
      break;
  }
  render();
  if (kind === "relations") return scrollToRelationship(id);
  if (kind === "write" && first) return selectPassage(first);
  const field = ["ov","plot"].includes(kind) ? document.querySelectorAll("#main .f:not(.ms)")[pos] : null;
  (field || document.querySelector(".detail, .memo-detail") || byId("main")).scrollIntoView({block:"center"});
}


/** 用語を含む部分だけmark要素にし、創作内容は必ずテキストとして追加します。 */
function highlightText(node, value, hits) {
  const text = String(value || "");
  const normalized = searchForm(text);
  let cursor = 0;
  while (cursor < text.length) {
    let start = text.length;
    let length = 0;
    for (const {term} of hits) {
      const index = normalized.indexOf(term,cursor);
      if (index >= 0 && (index < start || index === start && term.length > length)) {
        start = index;
        length = term.length;
      }
    }
    node.append(text.slice(cursor,start));
    if (!length) break;
    const mark = document.createElement("mark");
    mark.textContent = text.slice(start,start + length);
    node.append(mark);
    cursor = start + length;
  }
}


/** 同じ欄の近接した一致は一つの抜粋にまとめ、離れた語は別々に示します。 */
function searchSnippets(fields,hits,title) {
  const snippets = [];
  let lastField = -1;
  let end = 0;
  for (const {field,start,term} of hits) {
    const value = String(fields[field]);
    if (value === title || (field === lastField && start + term.length <= end)) continue;
    const begin = Math.max(0,start - 18);
    end = start + term.length + 26;
    lastField = field;
    snippets.push((begin ? "…" : "") + value.slice(begin,end) + (end < value.length ? "…" : ""));
  }
  return snippets;
}


/** 抜粋と移動先を組み合わせて、クリックできる結果を作ります。 */
function searchButton(result) {
  const {title,hits} = result;
  const button = document.createElement("button");
  button.className = "search-result";
  const heading = document.createElement("strong");
  highlightText(heading,title,hits);
  button.append(heading);
  for (const snippet of result.snippets) {
    const excerpt = document.createElement("span");
    highlightText(excerpt,snippet,hits);
    button.append(excerpt);
  }
  button.onclick = () => visitMatch(result);
  return button;
}


/** 大量に一致したときも、各分類を少しずつ描画します。 */
function resultGroup(kind, results) {
  const section = document.createElement("details");
  section.open = true;
  const summary = document.createElement("summary");
  summary.textContent = searchKinds[kind] + "（" + results.length + "件）";
  section.append(summary);
  const more = document.createElement("button");
  more.textContent = "さらに表示";
  let next = 0;
  more.onclick = () => {
    more.remove();
    for (const result of results.slice(next,next + 30)) section.append(searchButton(result));
    next += 30;
    if (next < results.length) section.append(more);
  };
  more.click();
  return section;
}


/** 一作品の検索を行い、画面で選択中の作品や保存状態は変更しません。 */
function collectMatches(work, series, groups, query, full, target = null) {
  const ctx = searchContext(work,series);
  let count = 0;

  /** タイトルだけの検索でも、本文と構成の文章は検索できるようにします。 */
  function add(kind, x, pos, title, custom) {
    if (!groups.has(kind)) return;
    const fields = custom || searchFields(kind,x,ctx);
    if (!full && !["write","plot"].includes(kind)) fields.length = 1;
    const hits = findTerms(fields,query);
    if (!hits) return;
    const heading = title || fields[0] || "（無題）";
    // 抜粋と移動先のIDだけを保持し、他作品の本文全体を結果に残しません。
    groups.get(kind).push({kind, pos, id:x.id, title:heading, hits, snippets:searchSnippets(fields,hits,heading), target});
    count++;
  }

  work.chars.forEach((c,i) => add("chars",c,i));
  work.relationships.forEach(r => add("relations",r));
  for (const sc of ["w","s"]) {
    if (sc === "s" && !series) continue;
    (sc === "w" ? work.refs : series.refs).forEach((g,gi) => g.items.forEach((item,ii) =>
      add(sc === "s" ? "shared" : "refs",item,{sc,gi,ii})));
  }
  work.memos.forEach(m => add("memo",m,null,memoTitleOf(m)));
  work.scenes.forEach(s => add("scenes",s));
  if (groups.has("write")) {
    const names = labels(work);
    smallsInOrder(work).forEach(s => add("write",s,null,[names[s.id] || "小箱",s.title].filter(Boolean).join(" ｜ ")));
  }
  work.fs.forEach(f => add("fs",f));
  const overview = ["logline","theme","anti","tcj","want","thru","goal","conflict","ending"];
  const ov = [work.title,...overview.map(key => work.ov[key])];
  add("ov",work,Math.max(0,(findTerms(ov,query)?.[0]?.field || 1) - 1),work.title || "作品概要",ov);
  const method = work.method || "kisho";
  METHODS[method].p.forEach((part,i) => {
    const title = METHODS[method].n + " ｜ " + part;
    add("plot",work,i,title,[title,work.pl[method]?.[i]]);
  });
  return count;
}


/** 開いている作品とその共有資料だけを対象に、分類別の結果を作ります。 */
function showMatches() {
  if (byId("find-scope").value !== "current") return resetWideSearch();
  clearTimeout(searchTimer);
  const list = byId("matches");
  const raw = byId("find-word").value.trim();
  const query = parseSearch(raw);
  const full = byId("find-full").checked;
  const groups = new Map([...document.querySelectorAll("#find-kinds input:checked")].map(el => [el.value,[]]));
  list.replaceChildren();
  if (!groups.size) {
    list.textContent = "検索対象を選んでください。";
    return;
  }
  if (!query.groups.length && !query.excluded.length) {
    list.textContent = "検索語を入力してください。";
    return;
  }
  const count = collectMatches(S,SRD,groups,query,full);
  list.append("検索結果 " + count + "件");
  for (const [kind,results] of groups) {
    if (results.length) list.append(resultGroup(kind,results));
  }
  list.scrollTop = 0;
}


/** 作品を切り替えたとき、別作品の検索語を表示しないようにします。 */
function openFinder() {
  resetWideSearch();
  byId("find-scope").value = "current";
  byId("find-scope").querySelector('[value="series"]').disabled = !curSid();
  byId("find-works").hidden = true;
  byId("find-actions").hidden = true;
  fillWorkChoices();
  finderOwner = WL.cur;
  const saved = searchHistory.get(WL.cur);
  byId("find-word").value = saved?.raw || "";
  byId("find-full").checked = saved?.full ?? true;
  for (const input of byId("find-kinds").querySelectorAll("input")) input.checked = saved?.kinds.includes(input.value) ?? true;
  byId("recent-words").replaceChildren(...(saved?.recent || []).map(value => new Option(value,value)));
  showMatches();
  byId("finder").showModal();
  byId("find-word").focus();
}


for (const [kind,name] of Object.entries(searchKinds)) {
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.value = kind;
  box.checked = true;
  label.append(box,name);
  byId("find-kinds").append(label);
}
for (const id of ["find-all","find-none"]) {
  byId(id).onclick = () => {
    byId("find-download").hidden = true;
    for (const input of byId("find-kinds").querySelectorAll("input")) input.checked = id === "find-all";
    showMatches();
  };
}
byId("find-open").onclick = openFinder;
byId("finder").oninput = event => {
  if (event.target.closest("#find-download")) return;
  byId("find-download").hidden = true;
  clearTimeout(searchTimer);
  if (event.target.id === "find-scope") {
    const scope = event.target.value;
    resetWideSearch();
    finderOwner = WL.cur;
    byId("find-actions").hidden = scope === "current";
    byId("find-works").hidden = scope !== "selected";
  }
  if (byId("find-scope").value !== "current") return resetWideSearch();
  if (event.target.id !== "find-word") return showMatches();
  byId("matches").textContent = "検索中…";
  searchTimer = setTimeout(showMatches,140);
};
byId("finder").onclose = () => {
  discardDownload();
  clearTimeout(searchTimer);
  const raw = byId("find-word").value.trim();
  const previous = searchHistory.get(finderOwner)?.recent || [];
  searchHistory.set(finderOwner,{
    raw, full:byId("find-full").checked,
    kinds:[...document.querySelectorAll("#find-kinds input:checked")].map(el => el.value),
    recent:[...new Set([raw,...previous].filter(Boolean))].slice(0,8)
  });
  stopWideSearch();
  if (!returnPosition) byId("matches").replaceChildren();
};


// 検索は端末のデータだけを使います。実行中の処理を区別して、古い結果の混入を防ぎます。
let finderOwner;
let wideJob = null;
let returnPosition = null;
let movingToResult = false;


/** 作品一覧の並びを保ち、同名の作品も番号で区別します。 */
function workCaption(work) {
  const index = WL.list.findIndex(w => w.id === work.id);
  return (index + 1) + ". " + (work.name || "（無題）");
}


/** 作品名をHTMLとして解釈しないよう、テキストで追加します。 */
function fillWorkChoices(selected = new Set([WL.cur])) {
  const field = byId("find-works");
  field.replaceChildren(field.querySelector("legend"));
  for (const work of WL.list) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = work.id;
    input.checked = selected.has(work.id);
    label.append(input,workCaption(work));
    field.append(label);
  }
}


/** 終了済みの作品の結果は残したまま、次の読み込みを停止します。 */
function stopWideSearch() {
  if (wideJob) byId("find-progress").textContent = "中止しました（" + wideJob.done + "／" + wideJob.total + "作品）";
  wideJob = null;
  byId("find-check").disabled = false;
  byId("find-catalog").disabled = false;
  byId("find-run").disabled = false;
  byId("find-stop").hidden = true;
}


/** 検索条件を変更したら、以前の結果に誤って移動できないようにします。 */
function resetWideSearch() {
  discardDownload();
  byId("find-download").hidden = true;
  clearTimeout(searchTimer);
  stopWideSearch();
  returnPosition = null;
  byId("find-back").hidden = true;
  byId("matches").replaceChildren();
  byId("find-progress").textContent = "";
}


/** シリーズ・全作品・指定作品から、検索する作品の一覧を確定します。 */
function searchTargets() {
  const scope = byId("find-scope").value;
  if (scope === "current") return WL.list.filter(w => w.id === WL.cur);
  if (scope === "series") return WL.list.filter(w => w.sid && w.sid === curSid());
  if (scope === "all") return WL.list.slice();
  const ids = new Set([...byId("find-works").querySelectorAll("input:checked")].map(el => el.value));
  return WL.list.filter(w => ids.has(w.id));
}


/** 同期の確認が必要なデータを検索結果の下に明記します。 */
function syncNote(id) {
  if (!ST.cfg) return "";
  if (conflicts.has(id)) return "競合中";
  if (ST.dirty[id]) return "未送信";
  if (ST.remote[id] > (ST.srv[id] || 0)) return "未受信の更新あり";
  return "";
}


/** 検索で使う接続は読み取り後に閉じ、作品数に応じて増え続けないようにします。 */
async function readSearchRecord(key, keyOnly = false) {
  const db = await idb();
  try {
    return await new Promise((resolve,reject) => {
      const store = db.transaction("kv").objectStore("kv");
      const request = keyOnly ? store.getKey(key) : store.get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}


/** 現在の作品は編集中の内容を使い、別作品はIndexedDBから一件だけ取得します。 */
async function localSearchData(meta) {
  const current = meta.id === WL.cur;
  const raw = current ? S : await readSearchRecord("S:" + meta.id);
  let series = null;
  if (meta.sid) {
    if (meta.sid === curSid() && SRD && !emptySeries.has(SRD)) series = SRD;
    else {
      const stored = await readSearchRecord("SR:" + meta.sid);
      if (stored) series = normSR(stored);
    }
  }
  if (!raw || current) return {work:raw,series};
  const work = Object.assign(blank(),raw);
  migrate(work);
  applyShared(work,series);
  return {work,series};
}


/** 作品名の下に、該当する分類だけを折りたたみ表示します。 */
function appendWorkResults(name, groups, count) {
  if (!count) return;
  const block = document.createElement("details");
  block.className = "work-results";
  block.open = true;
  const heading = document.createElement("summary");
  heading.textContent = name + "（" + count + "件）";
  block.append(heading);
  for (const [kind,results] of groups) {
    if (results.length) block.append(resultGroup(kind,results));
  }
  byId("matches").append(block);
}


/** 一作品ずつ照合し、読み込み失敗や未取得を「該当なし」と区別します。 */
async function runWideSearch(report = null) {
  resetWideSearch();
  const query = parseSearch(byId("find-word").value);
  const full = byId("find-full").checked;
  const kinds = [...document.querySelectorAll("#find-kinds input:checked")].map(el => el.value);
  const targets = searchTargets();
  const list = byId("matches");
  list.scrollTop = 0;
  if (report && (!targets.length || !kinds.length || !query.groups.length && !query.excluded.length)) {
    showDownloads(report.remaining || new Map(),report);
  }
  if (!targets.length) return void (list.textContent = "検索する作品を選んでください。");
  if (!kinds.length) return void (list.textContent = "検索対象を選んでください。");
  if (!query.groups.length && !query.excluded.length) return void (list.textContent = "検索語を入力してください。");
  const job = wideJob = {done:0,total:targets.length};
  const seen = new Set();
  const notes = new Set();
  const missing = new Map();
  const status = byId("find-progress");
  const total = document.createElement("b");
  const warnings = document.createElement("div");
  warnings.className = "hint search-notes";
  list.append(total,warnings);
  let matches = 0;
  let searched = 0;
  byId("find-check").disabled = true;
  byId("find-catalog").disabled = true;
  byId("find-run").disabled = true;
  byId("find-stop").hidden = false;
  for (const meta of targets) {
    if (wideJob !== job) return;
    const name = workCaption(meta);
    status.textContent = "検索中 " + (job.done + 1) + "／" + job.total + "作品";
    // キャッシュ済みの作品ばかりでも、各作品の間でキャンセルを受け付けます。
    await new Promise(resolve => setTimeout(resolve,0));
    if (wideJob !== job) return;
    try {
      const {work,series} = await localSearchData(meta);
      if (wideJob !== job) return;
      const seriesName = WL.series.find(s => s.id === meta.sid)?.name || "無題のシリーズ";
      if (meta.sid && !series) {
        missing.set(meta.sid,{id:meta.sid, shared:true, name:"共有資料・人物　" + seriesName});
      }
      if (meta.sid && syncNote(meta.sid)) notes.add(seriesName + "：" + syncNote(meta.sid));
      if (syncNote(meta.id)) notes.add(name + "：" + syncNote(meta.id));
      if (!work) {
        missing.set(meta.id,{id:meta.id, shared:false, name});
      } else {
        const groups = new Map(kinds.map(k => [k,[]]));
        if (!series || seen.has(meta.sid)) groups.delete("shared");
        const target = {id:meta.id,sid:meta.sid,query,full};
        const count = collectMatches(work,series,groups,query,full,target);
        const shared = groups.get("shared") || [];
        groups.delete("shared");
        appendWorkResults(name,groups,count - shared.length);
        if (shared.length) {
          appendWorkResults(seriesName + "（共有・" + name + "で開く）",new Map([["shared",shared]]),shared.length);
        }
        if (series) seen.add(meta.sid);
        searched++;
        matches += count;
      }
    } catch {
      notes.add(name + "：読み込み失敗");
    }
    if (wideJob !== job) return;
    job.done++;
    total.textContent = "検索結果 " + matches + "件";
    warnings.textContent = [...notes].join("\n");
  }
  stopWideSearch();
  showDownloads(missing,report);
  status.textContent = "検索完了 " + searched + "／" + targets.length + "作品";
}


byId("find-run").onclick = () => runWideSearch();
byId("find-stop").onclick = stopWideSearch;
byId("find-word").onkeydown = event => {
  if (!downloadJob && event.key === "Enter" && !event.isComposing && byId("find-scope").value !== "current") {
    event.preventDefault();
    byId("find-run").click();
  }
};


/** 移動元の編集と移動先の選択を同時に確定します。保存できなければ作品は切り替えません。 */
async function saveBeforeVisit(id) {
  const db = await idb();
  clearTimeout(pst);
  pst = null;
  const next = {...WL,cur:id};
  try {
    await new Promise((resolve,reject) => {
      const tx = db.transaction("kv","readwrite");
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore("kv");
      store.put(S,"S:" + WL.cur);
      if (SRD && curSid() && !emptySeries.has(SRD)) store.put(SRD,"SR:" + curSid());
      store.put(next,"WL");
    });
  } catch {
    persist();
    throw Error("現在の作品を保存できないため、移動を中止しました。");
  } finally {
    db.close();
  }
  WL = next;
}


/** 検索後の並べ替えや削除を考慮し、移動する直前にIDと検索条件を照合します。 */
async function visitLocalMatch(result) {
  const {target,kind} = result;
  const meta = WL.list.find(w => w.id === target.id);
  const stale = Error("検索後にデータが変わりました。もう一度検索してください。");
  if (!meta || meta.sid !== target.sid) throw stale;
  const {work,series} = await localSearchData(meta);
  if (!work) throw stale;
  const groups = new Map([[kind,[]]]);
  collectMatches(work,series,groups,target.query,target.full);
  const match = groups.get(kind).find(row => result.id ? row.id === result.id :
    kind === "ov" || JSON.stringify(row.pos) === JSON.stringify(result.pos));
  if (!match) throw stale;
  if (meta.id !== WL.cur) {
    await saveBeforeVisit(meta.id);
    S = work;
    SRD = series || (meta.sid ? normSR(null) : null);
    if (!series && SRD) emptySeries.add(SRD);
    Object.assign(SEL,{chars:0,cg:-1,relationship:null,r:{sc:"w",gi:0,ii:-1}});
    await migImgs();
    await loadImgs();
  }
  returnPosition = {list:byId("matches").scrollTop, dialog:byId("finder").scrollTop};
  byId("find-back").hidden = false;
  openSearchResult(kind,match.id,match.pos,match.hits[0]);
}


/** 作品内は即時移動し、横断検索の移動はバックアップや同期と順番に処理します。 */
async function visitMatch(result) {
  if (!result.target) return openSearchResult(result.kind,result.id,result.pos,result.hits[0]);
  if (movingToResult) return;
  movingToResult = true;
  const dialog = byId("finder");
  dialog.inert = true;
  stopWideSearch();
  const task = syncQueue.then(() => visitLocalMatch(result));
  syncQueue = task.catch(() => {});
  try {
    await task;
  } catch (error) {
    byId("find-progress").textContent = error.message || "作品を開けませんでした。";
  } finally {
    dialog.inert = false;
    movingToResult = false;
  }
}


byId("finder").oncancel = event => {
  if (movingToResult) event.preventDefault();
};
byId("find-back").onclick = () => {
  if (!returnPosition) return;
  const dialog = byId("finder");
  byId("find-scope").querySelector('[value="series"]').disabled = !curSid();
  dialog.showModal();
  dialog.scrollTop = returnPosition.dialog;
  byId("matches").scrollTop = returnPosition.list;
};


// 通常の検索では通信しません。更新確認と取得はそれぞれボタン操作で開始します。
let downloadJob = null;


/** 未送信の編集や削除待ち、別の同期処理が取得したデータを保護します。 */
function downloadBlock(item) {
  const {id,shared} = item;
  if (!/^[A-Za-z0-9_-]+$/.test(id) || id === "index" || shared !== id.startsWith("sr")) return "IDを確認できません";
  if (ST.del?.includes(id)) return "削除待ち";
  if (conflicts.has(id)) return "競合中";
  if (ST.dirty[id]) return "未送信の変更あり";
  if (failedWrites.has((shared ? "SR:" : "S:") + id)) return "端末保存に失敗した変更あり";
  if (item.remote) {
    if (item.config !== ST.cfg) return "同期設定が変わりました。更新を再確認してください";
    if (!item.base) return "前回の同期記録がないため、保存画面で確認してください";
    if (ST.srv[id] !== item.base || edits.get(id) !== item.revision) return "端末の状態が変わりました。更新を再確認してください";
    if (id === WL.cur && (pst || pendingWrites)) return "端末に保存中";
    if (shared && id === curSid() && (ST.dirty[WL.cur] || conflicts.has(WL.cur) || pst || failedWrites.has("S:" + WL.cur))) return "現在の作品に未送信の変更あり";
  }
  if (!item.remote && shared && id === curSid() && SRD && !emptySeries.has(SRD)) return "共有データを使用中";
  if (!item.remote && id === WL.cur) return "編集中";
  if (!WL.list.some(w => (shared ? w.sid : w.id) === id)) return "作品一覧が変更されました";
  return "";
}


/** 未取得と更新候補をまとめ、既存データの置き換えは明示的に選択してもらいます。 */
function showDownloads(missing, report) {
  // 再検索しても、未選択の更新候補と再試行できる項目を残します。
  for (const item of report?.updates || []) {
    if (!missing.has(item.id) && item.remote > (ST.srv[item.id] || 0)) missing.set(item.id,item);
  }
  const newer = [...missing.values()].filter(item => item.remote).length;
  const panel = byId("find-download");
  const list = byId("download-list");
  const message = byId("download-message");
  const boxes = new Map();
  list.replaceChildren();
  list.scrollTop = 0;
  panel.hidden = !missing.size && !report;
  byId("download-title").textContent = missing.size
    ? "ドライブ側が新しい " + newer + "件 ／ 未取得 " + (missing.size - newer) + "件"
    : report?.checked ? "更新確認の結果" : "取得後の再検索が完了しました";
  byId("download-options").hidden = !missing.size;
  message.textContent = report?.message || "";
  if (!missing.size) return;
  for (const item of missing.values()) {
    const label = document.createElement("label");
    const box = document.createElement("input");
    const reason = downloadBlock(item);
    const note = reason || report?.errors?.get(item.id);
    box.type = "checkbox";
    box.value = item.id;
    box.disabled = !!reason;
    box.checked = !reason && (report?.selected ? report.selected.has(item.id) : !item.remote);
    const info = document.createElement("span");
    info.textContent = (item.remote ? "更新　" : "未取得　") + item.name + (note ? "（" + note + "）" : "");
    if (item.remote) {
      const dates = document.createElement("small");
      dates.textContent = "前回同期 " + updateDateText(item.base) + " → ドライブ " + updateDateText(item.remote);
      info.append(dates);
    }
    label.append(box,info);
    list.append(label);
    boxes.set(box,item);
  }
  const button = byId("download-run");
  const selected = () => [...boxes].filter(([box]) => box.checked && !box.disabled).map(([,item]) => item);
  const update = () => {
    button.disabled = !ST.cfg || !selected().length;
  };
  list.oninput = update;
  for (const id of ["download-all","download-none"]) {
    byId(id).onclick = () => {
      for (const box of boxes.keys()) if (!box.disabled) box.checked = id === "download-all";
      update();
    };
  }
  if (!ST.cfg) message.textContent = "「保存」でGoogleドライブ同期を設定すると取得できます。";
  else if (!navigator.onLine) message.textContent = "オフラインです。接続後に取得ボタンを押してください。";
  button.textContent = report?.errors?.size ? "選択したデータを再取得して検索" : "Googleドライブから取得して再検索";
  if (newer) button.textContent = "選択した最新版を取得して再検索";
  button.onclick = () => downloadMissing(selected(),[...missing.values()].filter(item => item.remote));
  update();
}


/** 取得中は条件と移動先を固定し、キャンセルと画面を閉じる操作は残します。 */
function lockDownload(locked) {
  for (const node of document.querySelectorAll("#find-word,#find-scope,#find-works,#finder .find-options,#find-actions,#find-check,#find-catalog,#matches")) {
    node.inert = locked;
  }
  byId("download-options").hidden = locked;
  byId("download-stop").hidden = !locked;
  byId("download-stop").textContent = "取得をキャンセル";
}


/** 画面を閉じた場合、遅れて届く応答で検索画面を更新しないようにします。 */
function discardDownload() {
  if (!downloadJob) return;
  downloadJob.controller.abort();
  downloadJob = null;
  lockDownload(false);
}


/** 作品とシリーズの取り違えや、不完全な応答を保存前に検出します。 */
function validateDownload(item, result) {
  if (!result?.ok) throw Error(result?.error === "unauthorized" ? "同期の合言葉を確認してください" : "サーバーから取得できません");
  const data = result.data;
  if (!data) throw Error("ドライブにデータがありません");
  if (!Number.isSafeInteger(result.updated) || result.updated <= 0 ||
      !Array.isArray(data.chars) || !Array.isArray(data.refs) ||
      !data.refs.every(g => Array.isArray(g?.items)) ||
      (item.shared ? !Array.isArray(data.sharedFields) || "scenes" in data :
        !Array.isArray(data.scenes) || (data.method && !Object.hasOwn(METHODS,data.method)))) {
    throw Error("データ形式が正しくありません");
  }
  if (result.updated < Math.max(ST.srv[item.id] || 0,ST.remote[item.id] || 0)) throw Error("以前の同期より古いデータです");
  // 保存内容はサーバーのままとし、旧形式の変換はコピーで確認します。
  const copy = structuredClone(data);
  try {
    // 同じバックアップ形式で用いているID・配列・画像参照の検証も通します。
    const entry = {id:item.id,data:copy};
    checkArchive({
      format:"sousaku-library-1",images:{},
      works:item.shared ? [{id:"main",data:blank()}] : [entry],
      series:item.shared ? [entry] : []
    });
    if (item.shared) {
      if (copy.chars.some(person => !person.vals || typeof person.vals !== "object")) throw Error();
      normSR(copy);
    } else migrate(Object.assign(blank(),copy));
  } catch {
    throw Error("データ形式が正しくありません");
  }
}


/** 未取得なら追加し、更新時は取得開始前と同じ内容であることを保存処理の中で再確認します。 */
async function insertDownload(item, result, job, previous) {
  const db = await idb();
  try {
    if (job.controller.signal.aborted || ST.cfg !== job.config) return false;
    const blocked = downloadBlock(item);
    if (blocked) throw Error(blocked);
    // 開いている作品に異なる人物設定があれば、検索からの取得では変更しません。
    if (!item.remote && item.shared && curSid() === item.id) {
      for (const person of S.chars) {
        if (!person.sid) continue;
        const source = result.data.chars.find(c => c.id === person.sid);
        if (!source) continue;
        const changes = result.data.sharedFields.some(key => source.vals[key] !== undefined &&
          person[key] !== source.vals[key] && (person[key] || ST.dirty[WL.cur] || conflicts.has(WL.cur)));
        if (changes) throw Error("現在の作品の人物設定に違いがあります。「保存」で同期を確認してください");
      }
    }
    await new Promise((resolve,reject) => {
      const tx = db.transaction("kv","readwrite");
      tx.oncomplete = resolve;
      tx.onabort = () => reject(Error(tx.error?.name === "ConstraintError" ?
        "端末に保存済みのためスキップしました" : "端末に保存できません。空き容量をご確認ください"));
      const store = tx.objectStore("kv");
      const key = (item.shared ? "SR:" : "S:") + item.id;
      if (!item.remote) {
        store.add(result.data,key);
        return;
      }
      // 保存先を読み取ってから書くまで、他のタブの書き込みは同じ取引に割り込めません。
      const read = store.get(key);
      read.onsuccess = () => {
        const blocked = downloadBlock(item);
        let changed = false;
        try {
          const saved = JSON.parse(localStorage.getItem(SK) || "{}");
          changed = saved.dirty?.[item.id] || saved.del?.includes(item.id) ||
            (saved.srv?.[item.id] != null && saved.srv[item.id] !== item.base);
        } catch {
          changed = true;
        }
        if (blocked || changed || job.controller.signal.aborted || job.config !== ST.cfg ||
            JSON.stringify(read.result) !== JSON.stringify(previous)) {
          reject(Error(blocked || "端末の状態が変わったため更新を中止しました"));
          tx.abort();
          return;
        }
        store.put(result.data,key);
      };
    });
  } finally {
    db.close();
  }
  const id = item.id;
  const redraw = id === WL.cur || (item.shared && curSid() === id);
  if (item.remote && id === WL.cur) {
    S = Object.assign(blank(),result.data);
    migrate();
    applyShared();
  }
  if (item.shared && curSid() === id && (item.remote || emptySeries.has(SRD))) {
    SRD = normSR(result.data);
    // 編集中の作品には、シリーズで共有指定された欄だけを反映します。
    applyShared();
  }
  ST.srv[id] = result.updated;
  ST.remote[id] = result.updated;
  if (result.docUrl) ST.docs[id] = result.docUrl;
  stSave();
  refreshSaveDates();
  // 検索による再描画では画像を自動取得しません。
  if (redraw) render(false);
  return true;
}


/** 他の同期と処理順をそろえ、一件失敗しても残りを取得します。 */
async function downloadMissing(items, updates = [], refreshCatalog = false) {
  if (downloadJob || wideJob || (!items.length && !refreshCatalog)) return;
  if (refreshCatalog) {
    byId("find-download").hidden = false;
    byId("download-options").hidden = true;
    byId("download-title").textContent = "作品一覧の更新";
  }
  if (!ST.cfg) {
    byId("download-message").textContent = "「保存」でGoogleドライブ同期を設定してください。";
    return;
  }
  const replacing = items.filter(item => item.remote);
  if (replacing.length && !confirm("次の端末データをGoogleドライブの最新版で置き換えますか？\n" + replacing.map(item => item.name).join("\n"))) return;
  const message = byId("download-message");
  if (!navigator.onLine) {
    message.textContent = "オフラインです。接続後にもう一度お試しください。";
    return;
  }
  const job = downloadJob = {config:ST.cfg, controller:new AbortController()};
  const signal = job.controller.signal;
  const errors = new Map();
  const selected = new Set(items.map(item => item.id));
  const remaining = new Map();
  let catalogSummary = "";
  let catalogError = "";
  let saved = 0;
  lockDownload(true);
  message.textContent = "取得の準備中です…";
  byId("download-stop").onclick = () => {
    job.controller.abort();
    message.textContent = "取得を中止しています…";
  };
  const task = syncQueue.then(async () => {
    if (refreshCatalog) {
      if (signal.aborted || job.config !== ST.cfg) return;
      message.textContent = "Googleドライブの作品一覧を確認中…";
      try {
        catalogSummary = await refreshSearchCatalog(job);
        if (signal.aborted || job.config !== ST.cfg) return;
        // 一覧だけが先に同期された作品や、前回取得できなかった作品も対象に含めます。
        for (const item of driveTargets().values()) {
          if (signal.aborted || job.config !== ST.cfg) return;
          if (item.id === WL.cur || (item.shared && item.id === curSid() && SRD && !emptySeries.has(SRD))) continue;
          // 一覧の確認では本文を展開せず、端末にキーがあるかだけを調べます。
          if (await readSearchRecord((item.shared ? "SR:" : "S:") + item.id,true) !== undefined) continue;
          items.push(item);
          selected.add(item.id);
          remaining.set(item.id,item);
        }
      } catch (error) {
        catalogError = error.message || "作品一覧を取得できませんでした。";
        return;
      }
    }
    for (const [index,item] of items.entries()) {
      if (signal.aborted || ST.cfg !== job.config) break;
      message.textContent = "取得中 " + (index + 1) + "／" + items.length + "件　" + item.name;
      try {
        const blocked = downloadBlock(item);
        if (blocked) throw Error(blocked);
        const key = (item.shared ? "SR:" : "S:") + item.id;
        const previous = await readSearchRecord(key);
        if (!item.remote && previous !== undefined) {
          remaining.delete(item.id);
          continue;
        }
        if (item.remote && !previous) throw Error("端末データが見つかりません。再検索してください");
        if (signal.aborted || ST.cfg !== job.config) break;
        const result = await call({op:"get",id:item.id},45000,signal);
        if (signal.aborted || ST.cfg !== job.config) break;
        validateDownload(item,result);
        if (item.remote && (result.updated < item.remote || result.updated <= item.base)) throw Error("更新日時を再確認してください");
        if (await insertDownload(item,result,job,previous)) {
          saved++;
          remaining.delete(item.id);
        }
      } catch (error) {
        if (signal.aborted) break;
        errors.set(item.id,error.message || "取得できませんでした");
      }
    }
  });
  syncQueue = task.catch(() => {});
  try {
    await task;
  } finally {
    if (downloadJob === job) {
      downloadJob = null;
      lockDownload(false);
      const stopped = signal.aborted || ST.cfg !== job.config;
      const summary = catalogSummary + (stopped ? "取得を中止しました。" : "") + "端末に保存 " + saved + "件、失敗 " + errors.size + "件";
      if (refreshCatalog && !catalogSummary) {
        byId("download-options").hidden = true;
        message.textContent = stopped ? "作品一覧の更新を中止しました。" : catalogError;
      } else if (byId("finder").open) {
        const report = {message:catalogError || summary,errors,selected,updates,remaining};
        if (byId("find-scope").value === "current") {
          showMatches();
          showDownloads(await currentMissing(),report);
        } else await runWideSearch(report);
      }
    }
  }
}


/** 作品と所属シリーズを一覧化します。同じシリーズは一度だけ問い合わせます。 */
function driveTargets() {
  const targets = new Map();
  for (const work of searchTargets()) {
    targets.set(work.id,{id:work.id,shared:false,name:workCaption(work)});
    if (work.sid && !targets.has(work.sid)) {
      const name = WL.series.find(series => series.id === work.sid)?.name || "無題のシリーズ";
      targets.set(work.sid,{id:work.sid,shared:true,name:"共有資料・人物　" + name});
    }
  }
  return targets;
}


/** 現在の作品から未取得の共有資料を調べます。 */
async function currentMissing() {
  const missing = new Map();
  const sid = curSid();
  if (sid && (!SRD || emptySeries.has(SRD)) && !await readSearchRecord("SR:" + sid)) {
    missing.set(sid,driveTargets().get(sid));
  }
  return missing;
}


/** 検索結果を残したまま更新日時を確認します。statにknownを付けず本文の転送を避けます。 */
async function checkDriveUpdates() {
  if (wideJob || downloadJob) return;
  const targets = driveTargets();
  const panel = byId("find-download");
  const message = byId("download-message");
  panel.hidden = false;
  byId("download-options").hidden = true;
  byId("download-title").textContent = "Googleドライブの更新確認";
  if (!targets.size) return void (message.textContent = "確認する作品を選んでください。");
  if (!ST.cfg) return void (message.textContent = "「保存」でGoogleドライブ同期を設定してください。");
  if (!navigator.onLine) return void (message.textContent = "オフラインです。接続後にもう一度お試しください。");
  const job = downloadJob = {config:ST.cfg,controller:new AbortController()};
  const signal = job.controller.signal;
  const missing = new Map();
  const updates = [];
  const notes = [];
  let checked = 0;
  lockDownload(true);
  message.textContent = "同期処理の終了を待っています…";
  byId("download-stop").textContent = "確認をキャンセル";
  byId("download-stop").onclick = () => job.controller.abort();
  const task = syncQueue.then(async () => {
    for (const item of targets.values()) {
      if (signal.aborted || job.config !== ST.cfg) break;
      const {id,shared,name} = item;
      message.textContent = "確認中 " + (checked + 1) + "／" + targets.size + "件　" + name;
      try {
        const base = ST.srv[id] || 0;
        const revision = edits.get(id);
        const local = id === WL.cur || (shared && id === curSid() && SRD && !emptySeries.has(SRD)) ||
          !!await readSearchRecord((shared ? "SR:" : "S:") + id);
        if (signal.aborted || job.config !== ST.cfg) break;
        if (!local) {
          missing.set(id,item);
          checked++;
          continue;
        }
        const response = await call({op:"stat",id},45000,signal);
        if (signal.aborted || job.config !== ST.cfg) break;
        if (!response.ok) throw Error(response.error === "unauthorized" ? "同期の合言葉を確認してください" : "確認に失敗しました");
        const remote = response.updated;
        if (!Number.isSafeInteger(remote) || remote < 0) throw Error("更新日時が不正です");
        if (!remote) notes.push(name + "：ドライブにデータがありません");
        else if (remote > base) updates.push({...item,base,remote,revision,config:job.config});
        else if (remote < base) notes.push(name + "：前回の同期より古いデータです");
        checked++;
      } catch (error) {
        if (signal.aborted) break;
        notes.push(name + "：" + error.message);
      }
    }
  });
  syncQueue = task.catch(() => {});
  try {
    await task;
  } finally {
    if (downloadJob === job) {
      downloadJob = null;
      lockDownload(false);
      const stopped = signal.aborted || job.config !== ST.cfg;
      const status = (stopped ? "確認を中止しました。" : "確認完了　") + checked + "／" + targets.size + "件";
      if (!stopped && !updates.length && !missing.size && !notes.length) notes.push("ドライブ側が新しいデータはありません。");
      if (updates.length) notes.unshift("更新する項目を選んでください。");
      showDownloads(missing,{checked:true,updates,message:[status,...notes].join("\n")});
    }
  }
}


byId("find-check").onclick = checkDriveUpdates;


/** 作品一覧に重複IDや存在しないシリーズへの参照があれば、保存前に止めます。 */
function validateSearchCatalog(response) {
  if (!response?.ok) throw Error(response?.error === "unauthorized" ?
    "同期の合言葉を確認してください。" : "作品一覧を取得できませんでした。");
  const {list,series = []} = response.data || {};
  const invalid = Error("ドライブの作品一覧の形式を確認できません。端末の一覧は変更していません。");
  if (!Number.isSafeInteger(response.updated) || response.updated <= 0 ||
      !Array.isArray(list) || !list.length || !Array.isArray(series)) throw invalid;
  if (response.updated < Math.max(ST.srv.index || 0,ST.remote.index || 0)) {
    throw Error("以前の同期より古い一覧のため、更新を中止しました。");
  }
  const ids = new Set();
  const seriesIds = new Set();
  for (const entries of [series,list]) {
    for (const entry of entries) {
      const id = entry?.id;
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id) || id in Object.prototype ||
          id === "index" || id.startsWith("sr") !== (entries === series) || ids.has(id) ||
          (entry.name != null && typeof entry.name !== "string") ||
          (entry.sid && !seriesIds.has(entry.sid))) throw invalid;
      ids.add(id);
      if (entries === series) seriesIds.add(id);
    }
  }
  return {list,series};
}


/** 取得中の編集や別タブでの一覧変更があれば、書き込みを取りやめます。 */
async function commitSearchCatalog(job, previous, next, revision) {
  const db = await idb();
  try {
    await new Promise((resolve,reject) => {
      const tx = db.transaction("kv","readwrite");
      const store = tx.objectStore("kv");
      const read = store.get("WL");
      tx.oncomplete = resolve;
      tx.onabort = () => reject(Error("作品一覧を端末に保存できませんでした。"));
      read.onsuccess = () => {
        if (job.controller.signal.aborted || ST.cfg !== job.config ||
            edits.get("index") !== revision || ST.dirty.index || conflicts.has("index") ||
            JSON.stringify(WL) !== previous || JSON.stringify(read.result) !== previous) {
          reject(Error("端末の作品一覧が変更されました。保存状態を確認して再度お試しください。"));
          tx.abort();
          return;
        }
        store.put(next,"WL");
      };
    });
  } finally {
    db.close();
  }
}


/** 検索画面用に一覧だけを受信します。現在の作品と端末固有の項目は削除しません。 */
async function refreshSearchCatalog(job) {
  const signal = job.controller.signal;
  if (ST.dirty.index || conflicts.has("index") || failedWrites.has("WL") || ST.del?.length) {
    throw Error("作品一覧に未送信の変更または競合があります。「保存」で同期を確認してください。");
  }
  const previous = JSON.stringify(WL);
  const revision = edits.get("index");
  const response = await call({op:"get",id:"index"},45000,signal);
  if (signal.aborted || job.config !== ST.cfg) return "";
  const remote = validateSearchCatalog(response);
  const oldIds = new Set(WL.list.map(w => w.id));
  const added = remote.list.filter(w => !oldIds.has(w.id));
  const workIds = new Set(remote.list.map(w => w.id));
  const seriesIds = new Set(remote.series.map(s => s.id));
  const localWorks = WL.list.filter(w => !workIds.has(w.id));
  const localSeries = WL.series.filter(s => !seriesIds.has(s.id));
  const next = {...WL,list:[...remote.list,...localWorks],series:[...remote.series,...localSeries]};
  const oldSid = curSid();
  const newSid = next.list.find(w => w.id === WL.cur)?.sid || null;
  if (oldSid !== newSid && (ST.dirty[WL.cur] || ST.dirty[oldSid] || conflicts.has(WL.cur) || conflicts.has(oldSid))) {
    throw Error("現在の作品の所属シリーズに変更があります。先に「保存」で同期を確認してください。");
  }
  const seriesData = oldSid !== newSid && newSid ? await readSearchRecord("SR:" + newSid) : null;
  const nextSeries = oldSid !== newSid && newSid ? normSR(seriesData) : null;
  if (signal.aborted || job.config !== ST.cfg) return "";
  await commitSearchCatalog(job,previous,next,revision);
  WL = next;
  if (oldSid !== newSid) {
    SRD = nextSeries;
    if (SRD && !seriesData) emptySeries.add(SRD);
    applyShared();
  }
  ST.remote.index = response.updated;
  const retained = localWorks.length + localSeries.length;
  if (retained) {
    // 一覧の差分を自動でドライブに送り返さず、既存の競合画面で選択できるようにします。
    ST.dirty.index = true;
    conflicts.add("index");
  } else {
    ST.srv.index = response.updated;
  }
  stSave();
  const selected = new Set([...byId("find-works").querySelectorAll("input:checked")].map(input => input.value));
  fillWorkChoices(selected);
  const scope = byId("find-scope");
  scope.querySelector('[value="series"]').disabled = !newSid;
  if (scope.value === "series" && !newSid) {
    scope.value = "current";
    byId("find-actions").hidden = true;
  }
  render(false);
  const names = added.slice(0,5).map(w => w.name || "（無題）").join("、");
  const hint = added.length && scope.value === "selected" ? "新作は作品の選択欄から追加できます。\n" : "";
  return "作品一覧を更新しました。新作 " + added.length + "件" +
    (names ? "（" + names + (added.length > 5 ? " ほか" : "") + "）" : "") + "\n" + hint +
    (retained ? "端末だけにある項目を保持しました。作品一覧の競合を確認してください。\n" : "");
}


byId("find-catalog").onclick = () => downloadMissing([],[],true);
