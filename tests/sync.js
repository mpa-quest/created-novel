"use strict";

/** 隔離したブラウザーで再読み込みを行い、送信内容と更新日時を検査します。 */
(async () => {
  if (location.hostname !== "127.0.0.1" || (ST.cfg && ST.cfg.url !== "/mock")) throw Error("隔離環境が必要です。");
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const phase = sessionStorage.syncPhase;
  if (!phase) {
    check(!await kvGet("WL"), "空の端末が必要です。");
    ST.cfg = {url:"/mock"};
    ST.local.main = 123;
    ST.srv = {index:1, main:2};
    S.title = "再読み込み試験";
    S.chars = [{id:"a", name:"人物", keyItems:[], imgs:["one"], imgTitles:{one:"原本"}}];
    ST.up.one = 1;
    await kvSet("I:one","data:image/png;base64,AA==");
    await persistWL();
    await persist();
    stSave();
    sessionStorage.syncPhase = "clean";
    location.reload();
    return;
  }

  // GAS の更新確認と保存の応答を再現し、外部には接続しません。
  const requests = [];
  let server = {updated:2, data:await kvGet("S:main")};
  const originalFetch = window.fetch;
  window.fetch = async (url, options) => {
    if (url !== "/mock") return originalFetch(url,options);
    const req = JSON.parse(options.body);
    requests.push(req);
    if (req.id === "index") return Response.json({ok:true,updated:1});
    if (req.op === "put") {
      if (req.base !== server.updated) return Response.json({ok:false,error:"conflict"});
      server = {updated:server.updated+1,data:req.data};
    }
    const result = {ok:true,updated:server.updated};
    if (req.op === "get" || (req.op === "stat" && req.known !== server.updated)) result.data = server.data;
    return Response.json(result);
  };
  const puts = () => requests.filter(r=>r.op==="put").length;
  await init();
  await syncQueue;
  if (phase === "clean") {
    // 自動送信の待ち時間（3秒）が過ぎても余計な通信がないことを確認します。
    await new Promise(resolve => setTimeout(resolve, 3200));
    await syncQueue;
    check(puts()===0, "未編集の起動で作品を送信しました。");
    check(ST.local.main===123 && !ST.dirty.main && !pst, "閲覧で保存日時または編集状態が変化しました。");
    check(IMG.one && requests.length===2 && requests.every(r=>r.op==="stat" && !r.data), "更新確認以外の通信がありました。");
    await pull();
    check(puts()===0 && requests.length===4, "再確認で作品を送信しました。");
    S.title = "端末で編集中";
    save();
    flushPersist();
    await persist();
    sessionStorage.syncPhase = "pending";
    location.reload();
    return;
  }
  check(puts()===1 && server.data.title==="端末で編集中" && !ST.dirty.main, "未送信の編集を再起動後に一度だけ送れませんでした。");
  server.updated++;
  server.data.title = "別端末の変更";
  await pull();
  check(S.title===server.data.title && !conflicts.size && puts()===1, "未編集端末で更新を受信できませんでした。");
  // 同期設定を一時的に外してから再接続しても、編集を受信で消さないようにします。
  ST.cfg = null;
  S.title = "端末の変更";
  save();
  check(ST.dirty.main, "再接続前の変更が記録されていません。");
  ST.cfg = {url:"/mock"};
  server.updated++;
  server.data.title = "別端末の再編集";
  await pull();
  check(conflicts.has("main") && ST.dirty.main && S.title==="端末の変更", "同時編集の保護に失敗しました。");
  await syncDirty();
  check(puts()===1 && server.data.title==="別端末の再編集", "競合中に自動再送しました。");
  await pullDoc("main", true);
  check(!ST.dirty.main && !conflicts.size && S.title===server.data.title, "明示的な競合解決に失敗しました。");
  server.updated++;
  server.data.chars[0].imgs.push("two");
  await kvSet("I:two","data:image/png;base64,AA==");
  ST.up.two = 1;
  const read = IDBObjectStore.prototype.get;
  try {
    IDBObjectStore.prototype.get = function (key) {
      if (key==="I:two") {
        S.title = "画像読み込み中に編集";
        save();
      }
      return read.call(this,key);
    };
    await pullDoc("main");
  } finally {
    IDBObjectStore.prototype.get = read;
  }
  check(ST.dirty.main && S.title==="画像読み込み中に編集", "受信中の編集が消えました。");
  await syncDirty();
  check(puts()===2 && server.data.title===S.title && !ST.dirty.main, "受信中の変更を送信できませんでした。");
  check(!requests.some(r=>r.op==="imgput"), "原本が再送されました。");
  report("同期試験合格　未編集時は更新確認のみ、未送信分は1回、変更受信・競合保護・画像再送なし");
})().catch(error=>report(error.stack));
