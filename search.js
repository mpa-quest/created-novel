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
function searchContext() {
  return {
    people:new Map(S.chars.map(c => [c.id,c.name])),
    scenes:new Map(S.scenes.map(s => [s.id,s.title])),
    items:new Map([...S.refs,...(SRD?.refs || [])].flatMap(g => g.items.map(it => [it.id,it.title])))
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
function openSearchResult(kind, x, pos, first) {
  byId("finder").close();
  tab = kind;
  switch (kind) {
    case "chars":
    case "relations":
      tab = "chars";
      charQuery = "";
      Object.assign(SEL,{chars:kind === "chars" ? pos : S.chars.findIndex(c => c.id === x.aId), cg:-1,
        relationship:kind === "relations" ? x.id : null});
      break;
    case "refs":
    case "shared":
      tab = "refs";
      refQuery = "";
      SEL.r = pos;
      break;
    case "memo":
      Object.assign(MEMO_UI,{query:"",filterTags:[],selectedId:x.id});
      break;
    case "scenes":
      Object.assign(SEL,{scene:x.id,scenePart:"",sceneQuery:""});
      break;
    case "write":
      extraQueries.write = "";
      SEL.w = x.id;
      writeReading = false;
      break;
    case "fs":
      extraQueries.fs = "";
      SEL.f = x.id;
      break;
  }
  render();
  if (kind === "relations") return scrollToRelationship(x.id);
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
function searchButton(result) {
  const {kind,x,pos,title,hits,fields} = result;
  const button = document.createElement("button");
  button.className = "search-result";
  const heading = document.createElement("strong");
  highlightText(heading,title,hits);
  button.append(heading);
  let lastField = -1;
  let end = 0;
  for (const {field,start,term} of hits) {
    const value = String(fields[field]);
    if (value === title || (field === lastField && start + term.length <= end)) continue;
    const begin = Math.max(0,start - 18);
    end = start + term.length + 26;
    lastField = field;
    const excerpt = document.createElement("span");
    highlightText(excerpt,(begin ? "…" : "") + value.slice(begin,end) + (end < value.length ? "…" : ""),hits);
    button.append(excerpt);
  }
  button.onclick = () => openSearchResult(kind,x,pos,hits[0]);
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


/** 開いている作品とその共有資料だけを対象に、分類別の結果を作ります。 */
function showMatches() {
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
  const ctx = searchContext();
  let count = 0;

  /** タイトルだけの検索でも、本文と構成の文章は検索できるようにします。 */
  function add(kind, x, pos, title, custom) {
    if (!groups.has(kind)) return;
    const fields = custom || searchFields(kind,x,ctx);
    if (!full && !["write","plot"].includes(kind)) fields.length = 1;
    const hits = findTerms(fields,query);
    if (!hits) return;
    groups.get(kind).push({kind,x,pos,title:title || fields[0] || "（無題）",fields,hits});
    count++;
  }

  S.chars.forEach((c,i) => add("chars",c,i));
  S.relationships.forEach(r => add("relations",r));
  for (const sc of ["w","s"]) {
    if (sc === "s" && !SRD) continue;
    R(sc).forEach((g,gi) => g.items.forEach((item,ii) =>
      add(sc === "s" ? "shared" : "refs",item,{sc,gi,ii})));
  }
  memoList().forEach(m => add("memo",m,null,memoTitleOf(m)));
  S.scenes.forEach(s => add("scenes",s));
  if (groups.has("write")) {
    const names = labels();
    smallsInOrder().forEach(s => add("write",s,null,[names[s.id] || "小箱",s.title].filter(Boolean).join(" ｜ ")));
  }
  S.fs.forEach(f => add("fs",f));
  const overview = ["logline","theme","anti","tcj","want","thru","goal","conflict","ending"];
  const ov = [S.title,...overview.map(key => S.ov[key])];
  add("ov",S,Math.max(0,(findTerms(ov,query)?.[0]?.field || 1) - 1),S.title || "作品概要",ov);
  const method = S.method || "kisho";
  METHODS[method].p.forEach((part,i) => {
    const title = METHODS[method].n + " ｜ " + part;
    add("plot",S,i,title,[title,S.pl[method]?.[i]]);
  });
  list.append("検索結果 " + count + "件");
  for (const [kind,results] of groups) {
    if (results.length) list.append(resultGroup(kind,results));
  }
  list.scrollTop = 0;
}


/** 作品を切り替えたとき、別作品の検索語を表示しないようにします。 */
function openFinder() {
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
    for (const input of byId("find-kinds").querySelectorAll("input")) input.checked = id === "find-all";
    showMatches();
  };
}
byId("find-open").onclick = openFinder;
byId("finder").oninput = event => {
  clearTimeout(searchTimer);
  if (event.target.id !== "find-word") return showMatches();
  byId("matches").textContent = "検索中…";
  searchTimer = setTimeout(showMatches,140);
};
byId("finder").onclose = () => {
  clearTimeout(searchTimer);
  const raw = byId("find-word").value.trim();
  const previous = searchHistory.get(WL.cur)?.recent || [];
  searchHistory.set(WL.cur,{
    raw, full:byId("find-full").checked,
    kinds:[...document.querySelectorAll("#find-kinds input:checked")].map(el => el.value),
    recent:[...new Set([raw,...previous].filter(Boolean))].slice(0,8)
  });
  byId("matches").replaceChildren();
};
