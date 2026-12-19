// 共通操作は再描画される本文領域の外に置き、検索語と保存状態を保ちます。
const byId = id => document.getElementById(id);
const conflicts = new Set();
let pendingWrites = 0;
const failedWrites = new Set();


/** 保存処理が完了するまで「保存済み」に切り替えません。 */
async function storeLocal(key, value) {
  pendingWrites++;
  updateIndicator();
  try {
    await kvSet(key, value);
    failedWrites.delete(key);
  } catch {
    failedWrites.add(key);
  } finally {
    pendingWrites--;
    warn(failedWrites.size);
    updateIndicator();
  }
}


/** 通信の進捗とは別に、端末保存と競合の有無を表示します。 */
function updateIndicator() {
  if (!ST.cfg) conflicts.clear();
  for (const id of conflicts) {
    if (id !== "index" && !WL.list.some(w => w.id === id) && !WL.series.some(s => s.id === id)) conflicts.delete(id);
  }
  const local = failedWrites.size ? "端末保存失敗" : pst || pendingWrites ? "自動保存中" : "端末保存済み";
  const remote = conflicts.size ? "競合中・確認" : started ? "同期中" :
    ST.cfg && Object.values(ST.dirty).some(Boolean) ? "同期待ち" : "保存";
  byId("state").textContent = local + " ｜ " + remote;
  byId("state").classList.toggle("armed", !!conflicts.size || failedWrites.size);
}


/** 対象を記録して、別作品の同期が終わっても競合を確認できるようにします。 */
function conflictMsg(id) {
  conflicts.add(id);
  return "競合：" + syncLabel(id) + "を別の端末でも更新しています。上の「競合中・確認」を押してください。";
}


/** 名前や本文を文字列として表示し、検索語をHTMLとして解釈させません。 */
function showMatches() {
  const query = byId("find-word").value.trim().toLocaleLowerCase();
  const list = byId("matches");
  list.replaceChildren();
  if (!query) return;
  const full = byId("find-full").checked;
  const labelsById = labels();
  let count = 0;

  /** 見つかった項目ごとに、詳細を開くボタンを作ります。 */
  function add(kind, title, fields, page, select) {
    const values = [title, ...(full || page === "write" ? fields : [])];
    const hit = values.find(v => typeof v === "string" && v.toLocaleLowerCase().includes(query));
    if (!hit) return;
    const offset = hit.toLocaleLowerCase().indexOf(query);
    const button = document.createElement("button");
    button.className = "li";
    button.textContent = kind + "　" + (title || "（無題）") +
      (hit === title ? "" : "　" + hit.slice(Math.max(0, offset - 14), offset + query.length + 22));
    button.onclick = () => {
      byId("finder").close();
      select();
      tab = page;
      render();
      const editor = document.querySelector(".write-editor");
      if (editor) {
        editor.focus();
        editor.setSelectionRange(offset, offset + query.length);
      }
      (editor || document.querySelector(".detail, .scene-detail, .memo-detail") || byId("main")).scrollIntoView({block:"center"});
    };
    list.append(button);
    count++;
  }

  S.chars.forEach((c, i) => add("人物", c.name, [
    ...Object.entries(c).filter(([k]) => !["id","sid"].includes(k)).map(([,v]) => v),
    ...(c.extra || []).flatMap(x => [x.k, x.v])
  ], "chars", () => {
    charQuery = "";
    Object.assign(SEL, {chars:i, cg:-1, relationship:null});
  }));
  for (const sc of ["w","s"]) {
    if (sc === "s" && !SRD) continue;
    R(sc).forEach((g, gi) => g.items.forEach((item, ii) =>
      add(sc === "s" ? "共有資料" : "資料", item.title, [item.body, ...(item.texts || []).flatMap(x => [x.k,x.v])], "refs", () => {
        refQuery = "";
        SEL.r = {sc, gi, ii};
      })));
  }
  memoList().forEach(m => add("メモ", memoTitleOf(m), [m.body, ...(m.tags || [])], "memo", () =>
    Object.assign(MEMO_UI, {query:"", filterTags:[], selectedId:m.id})));
  S.scenes.forEach(s => add("箱書き", s.title, [s.event,s.place,s.memo,s.role,s.time], "scenes", () =>
    Object.assign(SEL, {scene:s.id, scenePart:"", sceneQuery:""})));
  smallsInOrder().forEach(s => {
    if (s.text?.toLocaleLowerCase().includes(query)) {
      add("本文", "", [s.text], "write", () => {
        SEL.w = s.id;
        writeReading = false;
      });
      list.lastChild.textContent = list.lastChild.textContent.replace("（無題）", () => [labelsById[s.id] || "小箱", s.title].filter(Boolean).join(" "));
    }
  });
  list.prepend("該当 " + count + " 件");
}


/** 小箱の並び順を一覧と共通にし、両端では移動を無効にします。 */
function writingControls(items, current) {
  const n = items.findIndex(s => s.id === current);
  return '<div class="bar"><button data-step="-1" ' + (n <= 0 ? "disabled" : "") + '>前の小箱</button>' +
    '<button data-step="1" ' + (n < 0 || n === items.length - 1 ? "disabled" : "") + '>次の小箱</button>' +
    '<button id="focus-mode">' + (document.body.classList.contains("focused") ? "集中表示を終了" : "集中表示") + '</button></div>';
}


/** 資料を削除したときにキーアイテムの指定が外れる人数を数えます。 */
function referenceImpact(scope, index, item) {
  const items = R(scope)[index].items;
  const ids = new Set((item === undefined ? items : [items[item]]).map(v => v.id));
  const count = S.chars.filter(c => c.keyItems?.some(id => ids.has(id))).length;
  return "資料" + ids.size + "件を削除し、この作品の" + count + "人のキーアイテム指定を解除します。" +
    (scope === "s" ? "共有先の作品からも資料が消えます。" : "") + "もう一度押して削除";
}


/** 関連先を数え、確認後に削除したIDだけを参照から取り除きます。 */
function confirmRemoval(kind, item) {
  const id = item.id;
  if (kind === "chars") {
    const scenes = S.scenes.filter(s => s.cids?.includes(id) || Object.hasOwn(s.aims || {}, id));
    const relations = S.relationships.filter(r => [r.aId,r.bId].includes(id));
    if (!confirm("人物を削除しますか？\n登場・目的の指定を解除する場面 " + scenes.length +
      "件、削除する人物関係 " + relations.length + "件、解除するキーアイテム " + (item.keyItems || []).length + "件")) return false;
    for (const scene of scenes) {
      scene.cids = (scene.cids || []).filter(x => x !== id);
      if (scene.aims) delete scene.aims[id];
    }
  }
  if (kind === "scenes") {
    const children = S.scenes.filter(s => s.pid === id);
    const relations = S.relationships.filter(r => r.sceneIds?.includes(id) || r.turns?.some(t => t.sceneId === id));
    const clues = S.fs.filter(f => f.plant?.includes(id) || f.pay?.includes(id));
    if (!confirm("箱と本文 " + cc(item) + "字を削除しますか？\n関連を解除する人物関係 " + relations.length +
      "件、伏線 " + clues.length + "件。子箱 " + children.length + "件は残し、親を付け替えます。")) return false;
    children.forEach(s => s.pid = item.pid || "");
    for (const f of clues) for (const k of ["plant","pay"]) f[k] = (f[k] || []).filter(x => x !== id);
  }
  return true;
}


/** 作品とシリーズをまとめ、同じ画像は一度だけ収録します。 */
async function exportLibrary() {
  const archive = {format:"sousaku-library-1", date:new Date().toISOString(), works:[], series:[], images:{}};
  const ids = new Set();
  for (const [entries, output] of [[WL.list, archive.works], [WL.series, archive.series]]) {
    for (const {id,name,sid} of entries.slice()) {
      let data = await getData(id);
      if (!data && ST.cfg) {
        const response = await call({op:"get", id});
        if (response.ok) data = response.data;
      }
      if (!data) throw Error("「" + (name || id) + "」を取得できません。同期後に再試行してください。");
      output.push({id,name,sid,data:structuredClone(data)});
      refIds(data).forEach(key => ids.add(key));
    }
  }
  for (const iid of ids) {
    let value = IMG[iid] || await kvGet("I:" + iid);
    if (!value && ST.cfg) {
      try {
        const result = await call({op:"imgget", iid});
        if (result.ok) value = result.data;
      } catch {
        // オフラインでも不足枚数を表示し、本文を退避できるようにします。
      }
    }
    if (value) archive.images[iid] = value;
  }
  const summary = checkArchive(archive);
  if (ids.size > Object.keys(archive.images).length && !confirm(summary + "\n不足画像を除いて保存しますか？")) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(archive)], {type:"application/json"}));
  link.download = "創作ノート_全作品_" + archive.date.slice(0,10) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  return summary;
}


/** 復元前に形式、重複ID、共有先、画像の有無を照合します。 */
function checkArchive(a) {
  const invalid = Error("全作品バックアップの形式または内容が正しくありません。");
  if (a?.format !== "sousaku-library-1" || !Array.isArray(a.works) || !a.works.length ||
      !Array.isArray(a.series) || !a.images || Array.isArray(a.images) || typeof a.images !== "object") throw invalid;
  const ids = new Set();
  const images = new Set();
  const validId = v => typeof v === "string" && /^[a-zA-Z0-9_-]+$/.test(v) && !(v in Object.prototype);
  for (const {id,data,sid} of [...a.series,...a.works]) {
    if (!validId(id) || ids.has(id) || !Array.isArray(data?.chars) || !Array.isArray(data.refs) ||
        (sid && !a.series.some(s => s.id === sid))) throw invalid;
    ids.add(id);
    for (const g of data.refs) if (!Array.isArray(g.items)) throw invalid;
    for (const item of [...owners(data), ...data.refs, ...(data.scenes || []), ...(data.relationships || []), ...(data.memos || []), ...(data.fs || [])]) {
      if (!item || typeof item !== "object" || (item.id != null && !validId(item.id))) throw invalid;
      if (item.imgs && !Array.isArray(item.imgs)) throw invalid;
    }
    for (const key of refIds(data)) {
      if (!validId(key)) throw invalid;
      images.add(key);
    }
  }
  for (const {data} of a.works) {
    for (const key of ["memos","relationships","fs","cg"]) {
      if (key in data && !Array.isArray(data[key])) throw invalid;
    }
    if (!Array.isArray(data.scenes) || (data.method && !Object.hasOwn(METHODS,data.method))) throw invalid;
  }
  for (const [id,v] of Object.entries(a.images)) {
    if (!images.has(id) || typeof v !== "string" || !/^data:image\/[\w.+-]+;base64,[a-z0-9+/]+=*$/i.test(v)) throw invalid;
  }
  const n = Object.keys(a.images).length;
  return "作品 " + a.works.length + "件、シリーズ " + a.series.length + "件、画像 " + n + "枚（不足 " + (images.size - n) + "枚）";
}


/** 元データを上書きしないよう新しいIDを割り当て、一覧も同じ取引で保存します。 */
async function restoreLibrary(file) {
  const a = JSON.parse(await file.text());
  const summary = checkArchive(a);
  const titles = [...a.series,...a.works].map(x => x.name || x.data.title || "（無題）");
  if (!confirm(new Date(a.date).toLocaleString() + "\n" + summary + "\n" + titles.join("、") +
    "\n既存データを残してコピーを追加しますか？ 同期設定がある場合は追加分も同期します。")) return;
  const next = structuredClone(WL);
  const seriesIds = new Map(a.series.map(x => [x.id, "sr" + newId()]));
  const imageIds = new Map();
  const rows = [];
  const added = [];
  for (const entry of [...a.series,...a.works]) {
    const series = seriesIds.has(entry.id);
    const id = seriesIds.get(entry.id) || "w" + newId();
    const data = entry.data;
    const meta = {id, name:(entry.name || data.title || "（無題）") + "（復元）"};
    if (entry.sid) meta.sid = seriesIds.get(entry.sid);
    (series ? next.series : next.list).push(meta);
    for (const old of refIds(data)) {
      if (imageIds.has(old)) continue;
      const key = newId();
      imageIds.set(old,key);
      if (a.images[old]) rows.push(["I:" + key,a.images[old]]);
    }
    for (const owner of owners(data)) {
      if (owner.imgs) owner.imgs = owner.imgs.map(key => imageIds.get(key));
      if (owner.imgTitles) owner.imgTitles = Object.fromEntries(Object.entries(owner.imgTitles)
        .filter(([key]) => imageIds.has(key)).map(([key,v]) => [imageIds.get(key),v]));
    }
    for (const r of data.relationships || []) {
      if (r.imageIds) r.imageIds = r.imageIds.map(key => imageIds.get(key)).filter(Boolean);
    }
    rows.push([(series ? "SR:" : "S:") + id,data]);
    added.push(id);
  }
  const db = await idb();
  await new Promise((resolve,reject) => {
    const tx = db.transaction("kv","readwrite");
    tx.oncomplete = resolve;
    tx.onabort = () => reject(Error("復元できませんでした。端末の空き容量をご確認ください。"));
    const store = tx.objectStore("kv");
    for (const [key,value] of rows) store.add(value,key);
    store.put(next,"WL");
  });
  WL = next;
  added.forEach(touch);
  touch("index");
  render();
  return "復元しました。作品一覧から選べます。 " + summary;
}


/** 競合した対象だけを受信・送信し、実行前に置換先を明示します。 */
function openConflicts() {
  const panel = byId("choices");
  panel.replaceChildren();
  for (const id of conflicts) {
    const name = id.startsWith("sr") ? "シリーズ「" + (WL.series.find(s => s.id === id)?.name || id) + "」" : syncLabel(id);
    const row = document.createElement("p");
    row.textContent = name + "　";
    for (const receive of [true,false]) {
      const button = document.createElement("button");
      button.textContent = receive ? "サーバーから復元" : "端末の内容で上書き";
      button.onclick = async () => {
        if (!confirm(name + "の" + (receive ? "端末" : "サーバー") + "側の内容を置き換えますか？" +
          (id === "index" ? " 一覧にない作品は表示されなくなります。" : ""))) return;
        panel.inert = true;
        try {
          await enqueueSync(Symbol(), () => receive ? pullDoc(id,true) : push(id,true));
        } finally {
          panel.inert = false;
          byId("resolution").close();
          if (conflicts.has(id)) alert("競合を解消できませんでした。保存画面をご確認ください。");
        }
      };
      row.append(button);
    }
    panel.append(row);
  }
  byId("resolution").showModal();
}


byId("state").onclick = () => {
  if (conflicts.size) return openConflicts();
  tab = "io";
  render();
  window.scrollTo(0,0);
};
byId("find-open").onclick = () => {
  showMatches();
  byId("finder").showModal();
  byId("find-word").focus();
};
byId("finder").oninput = showMatches;
document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.id === "focus-mode") {
    const active = document.body.classList.toggle("focused");
    button.textContent = active ? "集中表示を終了" : "集中表示";
  }
  if (button.dataset.step) {
    const items = smallsInOrder();
    SEL.w = items[items.findIndex(x => x.id === SEL.w) + Number(button.dataset.step)].id;
    render();
    document.querySelector(".detail").scrollIntoView({block:"start"});
  }
  if (button.id === "backup-all") runArchive();
});
document.addEventListener("change", event => {
  if (event.target.id === "restore-all" && event.target.files.length) {
    runArchive(event.target.files[0]);
    event.target.value = "";
  }
});


/** 処理中の二重操作を防ぎ、完了と失敗を同じ場所に表示します。 */
async function runArchive(file) {
  const busy = byId("archive-progress");
  busy.showModal();
  try {
    // 同期の途中で作品一覧が入れ替わらないよう、同期と同じ順番待ちに入れます。
    const task = syncQueue.then(() => file ? restoreLibrary(file) : exportLibrary());
    syncQueue = task.catch(() => {});
    const result = await task;
    if (result) alert(result);
  } catch (error) {
    alert(error instanceof SyntaxError ? "JSONファイルを読み取れませんでした。" : "処理を中止しました。 " + error.message);
  } finally {
    busy.close();
  }
}
