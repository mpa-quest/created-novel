/**
 * 創作ノート 同期用 Google Apps Script (Code.gs)
 *
 * このスクリプトは、Webアプリ「創作ノート」のデータをGoogleドライブに保存・同期し、
 * Googleドキュメントやスプレッドシートへ書き出すためのバックエンドプログラムです。
 *
 * 【設定手順】
 * 1. Googleドライブまたは https://script.google.com から新しいGASプロジェクトを作成し、このコードを貼り付けます。
 * 2. 画面左の歯車アイコン「プロジェクトの設定」→「スクリプト プロパティ」に以下を追加します：
 *    - プロパティ: TOKEN
 *    - 値: お好きな合言葉（パスワード）
 * 3. 画面右上の「デプロイ」→「新しいデプロイ」から種類「ウェブアプリ」を選択します：
 *    - 次のユーザーとして実行: 「自分」
 *    - アクセスできるユーザー: 「全員」
 * 4. 初回デプロイ時にGoogleドライブのアクセス権限を承認します。
 * 5. 発行された「ウェブアプリのURL」（末尾が /exec のもの）をアプリの「保存」タブに入力します。
 *
 * 【コーディングルール】
 * - 文字列は基本的にダブルクォーテーション（"）で囲む
 * - 関数と関数の間は2行あける
 * - 初心者にもわかりやすいドキュメンテーションおよび解説コメントをつける
 */


/**
 * Googleドライブ上に作成する専用フォルダの名前です。
 */
const FOLDER = "創作ノート";


/**
 * 創作ノートの保存先となるGoogleドライブのフォルダを取得します。
 * まだフォルダが存在しない場合は自動的に新しく作成します。
 * 毎回フォルダを探すと時間がかかるため、見つかったフォルダのIDをスクリプトプロパティに記憶（キャッシュ）して高速化しています。
 *
 * @returns {GoogleAppsScript.Drive.Folder} 保存先のフォルダオブジェクト
 */
function folder_() {
  // スクリプトプロパティ（キーと値を保存できる設定領域）を取得します
  const properties = PropertiesService.getScriptProperties();
  const folderId = properties.getProperty("FID");

  // すでに記憶しているフォルダIDがあれば、それを使ってフォルダを開きます
  if (folderId) {
    try {
      return DriveApp.getFolderById(folderId);
    } catch (e) {
      // フォルダが削除されていたりIDが無効な場合は、下に進んで再検索・再作成します
    }
  }

  // 「創作ノート」という名前のフォルダをGoogleドライブ全体から探します
  const folderIterator = DriveApp.getFoldersByName(FOLDER);
  const folder = folderIterator.hasNext()
    ? folderIterator.next()
    : DriveApp.createFolder(FOLDER);

  // 次回以降すばやくアクセスできるように、フォルダのIDを記憶させておきます
  properties.setProperty("FID", folder.getId());
  return folder;
}


/**
 * アプリ（フロントエンド）へ返すJSON形式のHTTPレスポンスを作成します。
 *
 * @param {Object} data 返却したいデータ（JavaScriptのオブジェクト）
 * @returns {GoogleAppsScript.Content.TextOutput} JSON形式のテキスト出力
 */
function out_(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}


/**
 * 作品やシリーズのデータの中から、「現在使われている画像ID」をすべて集めます。
 * 使われていない不要な画像を整理（ガベージコレクション）するときに呼び出されます。
 *
 * @param {Object} data 作品またはシリーズのデータオブジェクト
 * @param {Object} used 画像IDをキー、1を値として記録する辞書オブジェクト
 */
function collect_(data, used) {
  // 人物（キャラクター）に設定されている画像を収集します
  const characters = data.chars || [];
  characters.forEach(function (character) {
    const images = character.imgs || [];
    images.forEach(function (imageId) {
      used[imageId] = 1;
    });
  });

  // 資料（設定資料）に設定されている画像を収集します
  const referenceGroups = data.refs || [];
  referenceGroups.forEach(function (group) {
    const items = group.items || [];
    items.forEach(function (item) {
      const images = item.imgs || [];
      images.forEach(function (imageId) {
        used[imageId] = 1;
      });
    });
  });
}


/**
 * Googleドキュメント（原稿）またはGoogleスプレッドシート（設定表）を新規作成し、
 * 「書き出し」フォルダに保存する処理を行います。
 *
 * @param {Object} query アプリから送られてきた書き出しリクエスト情報
 * @returns {GoogleAppsScript.Content.TextOutput} 作成結果（URLや名前など）を含むJSONレスポンス
 */

/**
 * 自動更新する作品ドキュメントを保存する専用フォルダを取得します。
 * @returns {GoogleAppsScript.Drive.Folder} 保存先フォルダ
 */
function autoDocFolder_() {
  const root = folder_();
  const folders = root.getFoldersByName("AI参照用");
  return folders.hasNext() ? folders.next() : root.createFolder("AI参照用");
}


/**
 * ドキュメント内で使う見出しレベルを取得します。
 * @param {number} depth データの階層
 * @returns {GoogleAppsScript.Document.ParagraphHeading} 見出し
 */
function autoDocHeading_(depth) {
  if (depth <= 1) return DocumentApp.ParagraphHeading.HEADING1;
  if (depth === 2) return DocumentApp.ParagraphHeading.HEADING2;
  return DocumentApp.ParagraphHeading.HEADING3;
}


/**
 * 作品データ内の項目名を読みやすい日本語へ変換します。
 * @param {string} key データ項目名
 * @returns {string} 表示用ラベル
 */
function autoDocLabel_(key) {
  const labels = {
    ov: "作品概要", plot: "プロット", pl: "構成案", scenes: "箱書き",
    chars: "人物", refs: "資料", fs: "伏線", memos: "メモ",
    goal: "主人公の目的", notes: "作品メモ", logline: "ログライン",
    theme: "テーマ", anti: "アンチテーゼ", tcj: "天地人",
    want: "欲望", thru: "貫通行動", conflict: "障害",
    ending: "定着・余韻", ki: "起", sho: "承", ten: "転",
    ketsu: "結", lv: "箱の種類", part: "構成区分",
    role: "役割", event: "出来事", place: "場所", time: "時間",
    emv: "感情の動き", memo: "メモ", text: "本文", name: "名前",
    ruby: "ふりがな", grp: "区分", voice: "声優", line: "主なセリフ",
    secret: "秘密", status: "進捗", cids: "登場人物",
    title: "タイトル", body: "内容", note: "メモ", plant: "張る場面",
    pay: "回収場面", texts: "テキスト", k: "項目", v: "内容",
    keyItems: "キーアイテム", aims: "人物ごとの望むこと",
    extra: "その他の設定", imgTitles: "画像タイトル", method: "構成法",
    cg: "人物グループ", relationships: "人物関係"
  };
  return labels[key] || key;
}


/**
 * 関連する人物IDを人物名へ変換します。
 * @param {Array} ids 人物ID一覧
 * @param {Object} data 作品データ
 * @returns {Array} 人物名一覧
 */
function autoDocCharacterNames_(ids, data) {
  const characters = data.chars || [];
  return (ids || []).map(function (id) {
    const character = characters.find(function (item) { return item.id === id; });
    return character ? (character.name || "名前なし") : "";
  }).filter(String);
}


/**
 * 関連する場面IDを箱書きの名称へ変換します。
 * @param {Array} ids 小箱ID一覧
 * @param {Object} data 作品データ
 * @returns {Array} 箱書き名称一覧
 */
function autoDocSceneNames_(ids, data) {
  const scenes = data.scenes || [];
  return (ids || []).map(function (id) {
    const scene = scenes.find(function (item) { return item.id === id; });
    return scene ? (scene.title || scene.place || "小箱") : "";
  }).filter(String);
}


/**
 * 関連する資料IDを資料名へ変換します。
 * @param {Array} ids 資料ID一覧
 * @param {Object} data 作品データ
 * @returns {Array} 資料名一覧
 */
function autoDocItemNames_(ids, data) {
  const groups = data.refs || [];
  const items = [];
  groups.forEach(function (group) {
    (group.items || []).forEach(function (item) { items.push(item); });
  });
  return (ids || []).map(function (id) {
    const item = items.find(function (candidate) { return candidate.id === id; });
    return item ? (item.title || "名前なし") : "";
  }).filter(String);
}


/**
 * データ項目を読みやすい段落としてGoogleドキュメントへ追加します。
 * @param {GoogleAppsScript.Document.Body} body ドキュメント本文
 * @param {string} key 項目名
 * @param {*} value 項目値
 * @param {number} depth データの階層
 * @param {Object} data 作品データ全体
 */
function appendAutoDocValue_(body, key, value, depth, data) {
  if (value === null || value === undefined || value === "") return;
  if (key === "id" || key === "pid" || key === "sid" || key === "imgs") return;

  const label = autoDocLabel_(key);
  if (key === "lv") {
    const levelNames = { 1: "大箱", 2: "中箱", 3: "小箱" };
    body.appendParagraph(label + "：" + (levelNames[value] || value));
    return;
  }
  if (key === "status") {
    const statusNames = { "": "未着手", draft: "下書き", done: "推敲済み" };
    body.appendParagraph(label + "：" + (statusNames[value] || value));
    return;
  }
  if (key === "cids") {
    const names = autoDocCharacterNames_(value, data);
    if (names.length) body.appendParagraph(label + "：" + names.join("、"));
    return;
  }
  if (key === "plant" || key === "pay") {
    const scenes = autoDocSceneNames_(value, data);
    if (scenes.length) body.appendParagraph(label + "：" + scenes.join("、"));
    return;
  }
  if (key === "keyItems") {
    const names = autoDocItemNames_(value, data);
    if (names.length) body.appendParagraph(label + "：" + names.join("、"));
    return;
  }
  if (key === "imgTitles" && typeof value === "object") {
    const names = Object.keys(value).map(function (id) { return value[id]; }).filter(String);
    if (names.length) body.appendParagraph(label + "：" + names.join("、"));
    return;
  }
  if (key === "aims" && typeof value === "object") {
    Object.keys(value).forEach(function (id) {
      const character = (data.chars || []).find(function (item) { return item.id === id; });
      if (value[id]) body.appendParagraph((character ? character.name : "人物") + "が望むこと：" + value[id]);
    });
    return;
  }

  if (Array.isArray(value)) {
    value.forEach(function (item, index) {
      if (item && typeof item === "object") {
        const itemTitle = item.title || item.name || item.label || item.place || item.role || "";
        const heading = body.appendParagraph(label + " " + (itemTitle || (index + 1)));
        heading.setHeading(autoDocHeading_(depth + 1));
        Object.keys(item).forEach(function (childKey) {
          if (childKey === "title" && itemTitle === item.title) return;
          if (childKey === "name" && itemTitle === item.name) return;
          if (childKey === "label" && itemTitle === item.label) return;
          appendAutoDocValue_(body, childKey, item[childKey], depth + 2, data);
        });
      } else {
        appendAutoDocValue_(body, key, item, depth + 1, data);
      }
    });
    return;
  }

  if (typeof value === "object") {
    const heading = body.appendParagraph(label);
    heading.setHeading(autoDocHeading_(depth));
    Object.keys(value).forEach(function (childKey) {
      appendAutoDocValue_(body, childKey, value[childKey], depth + 1, data);
    });
    return;
  }

  body.appendParagraph(label + "：" + String(value));
}


/**
 * 設定・構成に使う項目だけを取り出します。同期用の原本は変更しません。
 * @param {Object} source 本文や管理情報も含む作品データ
 * @returns {Object} 参照用文書に含めるデータ
 */
function referenceData_(source) {
  const data = { title: source.title };
  // ov.goal は主人公の目的です。執筆目標の source.goal とは区別します。
  for (const key of ["ov", "plot", "pl", "method", "scenes", "chars", "cg", "relationships", "refs", "fs"]) {
    if (source[key] === undefined) continue;
    data[key] = source[key];
  }
  // 本文（text）や執筆状況（status）が混入しないよう、箱書きの項目を指定します。
  data.scenes = (source.scenes || []).map(function (scene) {
    const box = {};
    for (const key of ["id", "pid", "lv", "part", "title", "place", "time", "chars", "cids", "event", "memo", "role", "emv", "aims"]) {
      if (scene[key] !== undefined) box[key] = scene[key];
    }
    return box;
  });
  return data;
}


/**
 * エディタから手動実行する接続診断です。作品本文の出力や文書の変更はしません。
 * 既存の参照用文書がある場合は末尾位置だけを読んで空の文書を検出します。
 */
function checkReferenceDocs() {
  if (typeof Docs === "undefined") throw new Error("サービスに Google Docs API を追加してください");
  const props = PropertiesService.getScriptProperties().getProperties();
  const keys = Object.keys(props).filter(key => key.startsWith("AUTO_DOC_ID_") || key.startsWith("AUTO_DOC_DRAFT_"));
  if (!keys.length) {
    console.log("登録済みの参照用文書がないため、読み取り確認は未実施です。");
    return;
  }
  for (const key of keys) {
    const result = Docs.Documents.get(props[key], { fields: "body(content(endIndex))" });
    const parts = result.body.content;
    console.log(key + " の文書の長さ（UTF-16単位） " + (parts[parts.length - 1].endIndex - 2));
  }
}


/** 旧形式の文書も、次の同期で一度だけ設定・構成用に更新します。 */
function referenceVersion_(updated) {
  return "outline-v3-" + updated;
}


/**
 * 作品の最新データでGoogleドキュメントを新規作成または更新します。
 * @param {string} id 作品ID
 * @param {Object} data 作品データ
 * @param {number} updated サーバー側の更新日時
 * @returns {Object|null} ドキュメントURL
 */
function upsertAutoDoc_(id, data, updated) {
  if (!data || id === "index" || id.indexOf("sr") === 0) return null;
  data = referenceData_(data);

  const properties = PropertiesService.getScriptProperties();
  const safeId = String(id).replace(/[^A-Za-z0-9_-]/g, "_");
  const idKey = "AUTO_DOC_ID_" + safeId;
  const versionKey = "AUTO_DOC_UPDATED_" + safeId;
  const version = referenceVersion_(updated);
  let docId = properties.getProperty(idKey);
  const title = String(data.title || "（無題）").slice(0, 150) + "（創作ノート・自動更新）";
  if (typeof Docs === "undefined") {
    throw new Error("Apps ScriptのサービスにGoogle Docs API（識別子 Docs）を追加してください");
  }
  const draftKey = "AUTO_DOC_DRAFT_" + safeId;
  let stage = "設定・構成の変換";
  // 先にメモリ上で全文を組み立てます。項目の変換に失敗しても旧本文は残ります。
  const lines = [];
  const headings = [];
  const body = {
    /** 改行を含む本文でも見出しの位置を記録します。 */
    appendParagraph(text) {
      const index = lines.length;
      for (const line of String(text).split(/\r\n?|\n/)) lines.push(line);
      return {
        setHeading(style) { headings.push({ index, style }); }
      };
    }
  };
  body.appendParagraph(String(data.title || "（無題）")).setHeading(DocumentApp.ParagraphHeading.TITLE);
  body.appendParagraph("創作ノートの設定・構成を自動更新する参照用文書です。");
  body.appendParagraph("文書更新日時：" + Utilities.formatDate(new Date(Number(updated) || Date.now()), "Asia/Tokyo", "yyyy/MM/dd HH:mm"));
  Object.keys(data).forEach(function (key) {
    if (key !== "title") {
      appendAutoDocValue_(body, key, data[key], 1, data);
    }
  });
  // 段落ごとのサービス呼び出しを避け、見出しは文字で表現します。
  const styles = DocumentApp.ParagraphHeading;
  for (const { index, style } of headings) {
    const prefix = style === styles.TITLE ? "" : style === styles.HEADING1 ? "■ " :
      style === styles.HEADING2 ? "◆ " : "◇ ";
    lines[index] = prefix + lines[index];
  }
  const content = lines.join("\n").replace(/[\u0000-\u0008\u000b-\u001f\ue000-\uf8ff]/g, "");
  try {
    stage = "既存文書の確認";
    // 開けないだけで別文書を作らず、未完成の新規文書も次回は同じIDで再開します。
    const published = docId;
    docId = properties.getProperty(draftKey) || published;
    if (docId && DriveApp.getFileById(docId).isTrashed()) docId = null;
    if (!docId) {
      stage = "文書の作成";
      docId = Docs.Documents.create({ title }).documentId;
      properties.setProperty(draftKey, docId);
    }
    const file = DriveApp.getFileById(docId);
    if (docId !== published) {
      stage = "AI参照用フォルダへの移動";
      file.moveTo(autoDocFolder_());
    }
    stage = "文書の版と長さの取得";
    const fields = "revisionId,body(content(endIndex))";
    const before = Docs.Documents.get(docId, { fields });
    const parts = before.body.content;
    const endIndex = parts[parts.length - 1].endIndex - 1;
    if (docId === published && properties.getProperty(versionKey) === version &&
        endIndex === content.length + 1) return { url: file.getUrl() };
    const requests = [];
    // 文末の改行はDocsの必須要素です。削除と挿入は同一の更新要求にまとめます。
    if (endIndex > 1) {
      requests.push({ deleteContentRange: { range: { startIndex: 1, endIndex } } });
    }
    requests.push({ insertText: { location: { index: 1 }, text: content } });
    stage = "本文の一括更新";
    Docs.Documents.batchUpdate({
      writeControl: { requiredRevisionId: before.revisionId }, requests
    }, docId);
    stage = "保存結果の確認";
    const after = Docs.Documents.get(docId, { fields }).body.content;
    if (after[after.length - 1].endIndex !== content.length + 2) {
      throw new Error("保存後の文字数が一致しません");
    }
    if (file.getName() !== title) file.setName(title);
    const url = file.getUrl();
    stage = "文書リンクの登録";
    properties.setProperties({ [idKey]: docId, [versionKey]: version });
    properties.deleteProperty(draftKey);
    return { url };
  } catch (error) {
    throw new Error(stage + "で失敗しました。" + String(error.message || error).slice(0, 160));
  }
}


/**
 * 削除された作品に対応する自動更新ドキュメントをゴミ箱へ移します。
 * @param {string} id 作品ID
 */
function trashAutoDoc_(id) {
  if (id === "index" || id.indexOf("sr") === 0) return;
  const properties = PropertiesService.getScriptProperties();
  const safeId = String(id).replace(/[^A-Za-z0-9_-]/g, "_");
  const idKey = "AUTO_DOC_ID_" + safeId;
  const versionKey = "AUTO_DOC_UPDATED_" + safeId;
  const docId = properties.getProperty(idKey);
  if (docId) {
    try {
      DriveApp.getFileById(docId).setTrashed(true);
    } catch (e) {
      // 既に削除されたドキュメントは、そのまま整理を続けます。
    }
  }
  properties.deleteProperty(idKey);
  properties.deleteProperty(versionKey);
}

function exportOp_(query) {
  try {
    // 保存先のメインフォルダを取得します
    const rootFolder = folder_();

    // メインフォルダの中に「書き出し」という名前のサブフォルダがあるか確認し、無ければ作成します
    const subFolderIterator = rootFolder.getFoldersByName("書き出し");
    const subFolder = subFolderIterator.hasNext()
      ? subFolderIterator.next()
      : rootFolder.createFolder("書き出し");

    // ファイルのタイトルを決定します（長すぎる場合は200文字までに制限します）
    const title = String(query.title || "書き出し").slice(0, 200);

    // ----------------------------------------------------
    // 1. Googleドキュメント（原稿）への書き出し処理
    // ----------------------------------------------------
    if (query.kind === "doc") {
      // 新しいGoogleドキュメントを作成します
      const doc = DocumentApp.create(title);
      const body = doc.getBody();

      // 見出しの種類を定義します
      const headingStyles = {
        title: DocumentApp.ParagraphHeading.TITLE,
        h1: DocumentApp.ParagraphHeading.HEADING1,
        h2: DocumentApp.ParagraphHeading.HEADING2,
        h3: DocumentApp.ParagraphHeading.HEADING3
      };

      // 各段落ブロックを順番に追加していきます
      const blocks = query.blocks || [];
      blocks.forEach(function (block, index) {
        const text = String(block.text || "");
        let paragraph;

        if (index === 0) {
          // 最初の段落はドキュメント作成時に自動で作られている1行目を使用します
          paragraph = body.getParagraphs()[0];
          paragraph.setText(text);
        } else {
          // 2行目以降は新しい段落を追加します
          paragraph = body.appendParagraph(text);
        }

        // 指定された見出しスタイルを適用します（指定がなければ本文スタイル）
        const heading = headingStyles[block.t] || DocumentApp.ParagraphHeading.NORMAL;
        paragraph.setHeading(heading);
      });

      // 変更を保存してドキュメントを閉じます
      doc.saveAndClose();

      // 作成されたファイルはマイドライブ直下にできるため、「書き出し」フォルダに移動します
      const file = DriveApp.getFileById(doc.getId());
      file.moveTo(subFolder);

      // 返却用のデータを用意します
      const result = {
        ok: true,
        url: doc.getUrl(),
        name: title
      };

      // PDFも同時に作成するオプションがオンの場合
      if (query.pdf) {
        const pdfBlob = file.getAs("application/pdf");
        pdfBlob.setName(title + ".pdf");
        const pdfFile = subFolder.createFile(pdfBlob);
        result.pdf = pdfFile.getUrl();
      }

      return out_(result);
    }

    // ----------------------------------------------------
    // 2. Googleスプレッドシートへの書き出し処理
    // ----------------------------------------------------
    if (query.kind === "sheet") {
      // 新しいスプレッドシートを作成します
      const spreadsheet = SpreadsheetApp.create(title);
      const firstSheet = spreadsheet.getSheets()[0];

      // 数式インジェクション（=や+で始まる文字が数式として誤認・暴発する問題）を防ぐ関数です
      const sanitizeCellValue = function (value) {
        if (typeof value === "string" && /^[=+\-@]/.test(value)) {
          return "'" + value;
        }
        return value;
      };

      const sheetList = query.sheets || [];
      sheetList.forEach(function (sheetData, sheetIndex) {
        // 1枚目のシートは既存のシートを使い、2枚目以降は新しく挿入します
        const sheet = sheetIndex === 0 ? firstSheet : spreadsheet.insertSheet();

        // シートの名前を設定します（最大90文字）
        const sheetName = String(sheetData.name || ("シート" + (sheetIndex + 1))).slice(0, 90);
        sheet.setName(sheetName);

        const rows = sheetData.rows || [];
        if (rows.length === 0) {
          return;
        }

        // 列数の最大値を調べます（すべての行の幅を揃えるため）
        let maxColumns = 1;
        rows.forEach(function (row) {
          if (row.length > maxColumns) {
            maxColumns = row.length;
          }
        });

        // データを二次元配列として整えます（短い行には空文字を埋めて長方形にします）
        const tableData = rows.map(function (row) {
          const sanitizedRow = row.map(sanitizeCellValue);
          while (sanitizedRow.length < maxColumns) {
            sanitizedRow.push("");
          }
          return sanitizedRow;
        });

        // セルにデータを一括で書き込み、折り返しと上揃えを設定します
        sheet.getRange(1, 1, tableData.length, maxColumns)
          .setValues(tableData)
          .setWrap(true)
          .setVerticalAlignment("top");

        // 1行目（ヘッダー行）を固定し、太字・薄い青色の背景にして見やすくします
        sheet.setFrozenRows(1);
        sheet.getRange(1, 1, 1, maxColumns)
          .setFontWeight("bold")
          .setBackground("#E3ECF5");

        // 列の幅を見やすく自動調整します（長い文章が入りやすい列は広めにします）
        const headerRow = rows[0];
        for (let columnIndex = 0; columnIndex < maxColumns; columnIndex++) {
          const headerText = String(headerRow[columnIndex] || "");
          const isWideColumn = /出来事|内容|メモ|登場するシーン|役割|機能|場面|追加項目/.test(headerText);
          sheet.setColumnWidth(columnIndex + 1, isWideColumn ? 260 : 130);
        }
      });

      // マイドライブ直下から「書き出し」フォルダへ移動します
      DriveApp.getFileById(spreadsheet.getId()).moveTo(subFolder);

      return out_({
        ok: true,
        url: spreadsheet.getUrl(),
        name: title
      });
    }

    // doc でも sheet でもない未知の書き出し種別の場合
    return out_({
      ok: false,
      error: "unknown kind"
    });

  } catch (error) {
    // エラーが発生した場合はエラーメッセージを返します
    return out_({
      ok: false,
      error: String((error && error.message) || error)
    });
  }
}


/**
 * ブラウザから直接URLを開いたとき（GETリクエスト）に応答する関数です。
 * 動作確認用として機能します。
 *
 * @returns {GoogleAppsScript.Content.TextOutput} 接続確認メッセージを含むJSONレスポンス
 */
function doGet() {
  return out_({
    ok: true,
    msg: "sousaku-note sync"
  });
}


/**
 * アプリからデータ同期や保存のリクエストが送信されたとき（POSTリクエスト）に呼ばれるメイン処理です。
 *
 * @param {Object} e POSTリクエストの情報（送信されたデータなどを含むイベントオブジェクト）
 * @returns {GoogleAppsScript.Content.TextOutput} 実行結果を含むJSONレスポンス
 */
function doPost(e) {
  let query;

  // 送信されたJSON文字列を解析（パース）します
  try {
    query = JSON.parse(e.postData.contents);
  } catch (parseError) {
    return out_({
      ok: false,
      error: "bad request"
    });
  }

  // スクリプトプロパティに設定した合言葉（TOKEN）を取得し、照合します
  const savedToken = PropertiesService.getScriptProperties().getProperty("TOKEN");
  if (!savedToken || query.token !== savedToken) {
    return out_({
      ok: false,
      error: "unauthorized"
    });
  }

  // 作品IDやファイル名を安全な文字（英数字・ハイフン・アンダースコア）のみに正規化します
  const id = String(query.id || "main").replace(/[^A-Za-z0-9_-]/g, "");

  // ドキュメントやスプレッドシートの書き出しは時間がかかるため、排他ロックの外側で実行します
  if (query.op === "export") {
    return exportOp_(query);
  }

  // 同じ作品だけ重複更新を防ぎ、別作品の書き込みは待たせません。
  if (query.op === "mirror") {
    const ticket = reserveDoc_(id);
    if (!ticket) return out_({ ok: false, error: "busy" });
    try {
      const files = folder_().getFilesByName(id + ".json");
      if (!files.hasNext()) return out_({ ok: false, error: "missing" });
      const file = files.next();
      const saved = JSON.parse(file.getBlob().getDataAsString("UTF-8"));
      const doc = upsertAutoDoc_(id, saved.data, saved.updated);
      if (file.isTrashed()) {
        trashAutoDoc_(id);
        return out_({ ok: false, error: "missing" });
      }
      return out_({ ok: true, docUrl: doc ? doc.url : "", updated: saved.updated });
    } catch (error) {
      console.error("参照用文書の更新エラー", String(error.message || error));
      // HTMLのエラー画面ではなく、アプリが表示できる形で原因を返します。
      return out_({ ok: false, error: "document", detail: String(error.message || error).slice(0, 200) });
    } finally {
      releaseDoc_(ticket);
    }
  }

  // 読み取り専用の画像取得は、作品保存のロックを占有しません。
  if (query.op === "images" && Array.isArray(query.ids)) {
    const folder = folder_();
    const images = [];
    let size = 0;
    for (const imageId of query.ids.slice(0, 6)) {
      if (typeof imageId !== "string" || !/^[A-Za-z0-9_-]+$/.test(imageId)) {
        return out_({ ok: false, error: "bad id" });
      }
      const files = folder.getFilesByName("img_" + imageId + ".txt");
      const data = files.hasNext() ? files.next().getBlob().getDataAsString("UTF-8") : "";
      images.push(data);
      size += data.length;
      if (size >= 3000000) break;
    }
    return out_({ ok: true, images });
  }

  // 同時に複数の端末から書き込みが衝突してデータが壊れるのを防ぐため、スクリプトロックを取得します
  const lock = LockService.getScriptLock();
  lock.waitLock(20000); // 最大20秒間ロックを待機

  try {
    // ----------------------------------------------------
    // 操作1: gc（不要な画像のクリーンアップ・整理）
    // どの作品・シリーズからも参照されていない画像をゴミ箱に移します（24時間以内の画像は誤削除防止のため保護）
    // ----------------------------------------------------
    if (query.op === "gc") {
      const folder = folder_();
      const files = folder.getFiles();
      const usedImages = {};
      const imageFiles = [];

      // フォルダ内のファイルを順に確認します
      while (files.hasNext()) {
        const file = files.next();
        const fileName = file.getName();

        // 画像ファイル（img_*.txt）の場合は一覧に追加して後でチェックします
        if (fileName.indexOf("img_") === 0) {
          imageFiles.push(file);
          continue;
        }

        // 作品データやインデックスデータ以外のファイルはスキップします
        if (fileName === "index.json" || !/\.json$/.test(fileName)) {
          continue;
        }

        // 作品・シリーズのJSONデータから、使われている画像IDを収集します
        try {
          const content = file.getBlob().getDataAsString("UTF-8");
          const jsonData = JSON.parse(content).data || {};
          collect_(jsonData, usedImages);
        } catch (readError) {
          return out_({
            ok: false,
            error: "読み取れないファイルがあるため中止しました: " + fileName
          });
        }
      }

      // 追加から24時間以内の画像は保護（ grace 期間 ）
      const graceTime = 24 * 3600 * 1000;
      const currentTime = Date.now();
      let trashedCount = 0;
      let trashedBytes = 0;

      imageFiles.forEach(function (imageFile) {
        // ファイル名 "img_<ID>.txt" から画像IDを抽出します
        const imageId = imageFile.getName().slice(4, -4);
        const fileAge = currentTime - imageFile.getDateCreated().getTime();

        // どこからも使われておらず、かつ作成から24時間以上経過している画像のみゴミ箱に移動します
        if (!usedImages[imageId] && fileAge > graceTime) {
          trashedBytes += imageFile.getSize();
          imageFile.setTrashed(true);
          trashedCount++;
        }
      });

      return out_({
        ok: true,
        trashed: trashedCount,
        bytes: trashedBytes
      });
    }

    // ----------------------------------------------------
    // 操作2: usage（ドライブの使用量調査）
    // 創作ノートフォルダ内の合計容量・画像枚数・作品ファイル数を計算します
    // ----------------------------------------------------
    if (query.op === "usage") {
      const files = folder_().getFiles();
      let totalBytes = 0;
      let imageCount = 0;
      let docCount = 0;

      while (files.hasNext()) {
        const file = files.next();
        totalBytes += file.getSize();

        if (file.getName().indexOf("img_") === 0) {
          imageCount++;
        } else {
          docCount++;
        }
      }

      return out_({
        ok: true,
        bytes: totalBytes,
        imgs: imageCount,
        docs: docCount
      });
    }

    // ----------------------------------------------------
    // 操作3: imgput / imgget（画像の保存および取得）
    // 画像はBase64形式のテキストデータとして img_<ID>.txt に個別に保存されます
    // ----------------------------------------------------
    if (query.op === "imgput" || query.op === "imgget") {
      const imageId = String(query.iid || "").replace(/[^A-Za-z0-9_-]/g, "");
      if (!imageId) {
        return out_({
          ok: false,
          error: "bad id"
        });
      }

      const folder = folder_();
      const imageFileName = "img_" + imageId + ".txt";
      const fileIterator = folder.getFilesByName(imageFileName);

      // 画像の取得 (imgget)
      if (query.op === "imgget") {
        if (fileIterator.hasNext()) {
          const fileData = fileIterator.next().getBlob().getDataAsString("UTF-8");
          return out_({
            ok: true,
            data: fileData
          });
        }
        return out_({
          ok: false,
          error: "not found"
        });
      }

      // 画像の保存 (imgput)
      // 同じIDの画像がまだ存在しない場合のみ新規作成します（既存の画像は上書き不要）
      if (!fileIterator.hasNext()) {
        folder.createFile(imageFileName, String(query.data || ""), MimeType.PLAIN_TEXT);
      }

      return out_({
        ok: true
      });
    }

    // ----------------------------------------------------
    // 操作4: del, stat, get, put（作品データの同期・操作）
    // 作品ごとのデータは <ID>.json（例: main.json や w123.json）に保存されます
    // ----------------------------------------------------
    const folder = folder_();
    const fileName = id + ".json";
    const fileIterator = folder.getFilesByName(fileName);
    const targetFile = fileIterator.hasNext() ? fileIterator.next() : null;

    // 作品の削除 (del)
    if (query.op === "del") {
      if (targetFile) {
        targetFile.setTrashed(true);
      }
      trashAutoDoc_(id);
      return out_({
        ok: true
      });
    }

    // 新しいアプリには変更分を同じ応答で返し、再問い合わせを省きます。
    const checking = query.op === "stat";
    const timestamp = checking && targetFile ? Number(targetFile.getDescription()) : 0;
    const unchanged = timestamp && timestamp === query.known;
    const currentData = targetFile && !unchanged
      ? JSON.parse(targetFile.getBlob().getDataAsString("UTF-8"))
      : null;

    if (checking || query.op === "get") {
      const updated = unchanged ? timestamp : currentData ? currentData.updated : 0;
      const result = { ok: true, updated: updated };
      if (!unchanged && (!checking || query.known !== undefined)) {
        result.data = currentData ? currentData.data : null;
      }
      if (updated && id !== "index" && !id.startsWith("sr")) {
        const props = PropertiesService.getScriptProperties();
        const docId = props.getProperty("AUTO_DOC_ID_" + id);
        if (docId) result.docUrl = "https://docs.google.com/document/d/" + docId + "/edit";
        // アプリを閉じて文書更新が中断された場合も、次回の同期で追いつきます。
        result.docPending = !docId || props.getProperty("AUTO_DOC_UPDATED_" + id) !== referenceVersion_(updated);
      }
      return out_(result);
    }

    // 作品データの保存 (put)
    if (query.op === "put") {
      // 競合検知（コンフリクトチェック）：
      // 端末側が持っている前回の更新時刻と、サーバー上の現在の更新時刻が一致しない場合、
      // 別の端末で先に更新されているため、誤って上書きしないよう競合エラーを返します。
      // ※強制上書き（force）の場合は query.base が -1 になります。
      if (currentData && query.base !== -1 && query.base !== currentData.updated) {
        return out_({
          ok: false,
          error: "conflict",
          updated: currentData.updated
        });
      }

      const now = Date.now();
      const payload = JSON.stringify({
        updated: now,
        data: query.data
      });

      if (targetFile) {
        // すでにファイルがある場合は内容を更新します
        targetFile.setContent(payload);
        targetFile.setDescription(String(now));
      } else {
        // 新しい作品の場合はファイルを新規作成します
        folder.createFile(fileName, payload, MimeType.PLAIN_TEXT)
          .setDescription(String(now));
      }

      // 前の版の文書が完成済みで設定・構成が同じなら、本文の保存だけで完了します。
      // 比較に失敗しても、すでに成功した作品保存には影響させません。
      if (currentData && id !== "index" && !id.startsWith("sr")) {
        try {
          const props = PropertiesService.getScriptProperties();
          const key = "AUTO_DOC_UPDATED_" + id;
          const docId = props.getProperty("AUTO_DOC_ID_" + id);
          if (docId && props.getProperty(key) === referenceVersion_(currentData.updated) &&
              JSON.stringify(referenceData_(currentData.data)) === JSON.stringify(referenceData_(query.data))) {
            props.setProperty(key, referenceVersion_(now));
            return out_({ ok: true, updated: now, docPending: false,
              docUrl: "https://docs.google.com/document/d/" + docId + "/edit" });
          }
        } catch (error) {
          console.warn("参照用文書の差分を確認できなかったため、通常の更新を行います。");
        }
      }

      // 旧アプリからの保存では従来どおり文書の完成まで待ちます。
      if (query.deferDoc) {
        return out_({ ok: true, updated: now, docPending: id !== "index" && !id.startsWith("sr") });
      }

      let mirror = null;
      let docError = "";
      try {
        if (id !== "index" && !id.startsWith("sr")) {
          const ticket = reserveDoc_(id);
          if (!ticket) throw new Error("参照用文書は更新待ちです");
          try {
            mirror = upsertAutoDoc_(id, query.data, now);
          } finally {
            releaseDoc_(ticket);
          }
        }
      } catch (e) {
        docError = String(e && e.message ? e.message : e).slice(0, 300);
      }

      return out_({
        ok: true,
        updated: now,
        docUrl: mirror ? mirror.url : "",
        docError: docError
      });
    }

    // 未知の操作コマンドの場合
    return out_({
      ok: false,
      error: "unknown op"
    });

  } finally {
    // 処理が終わったら必ずロックを解放して、他の通信を受け入れられるようにします
    lock.releaseLock();
  }
}


/**
 * 作品ごとの更新予約を登録します。共通ロックは予約の読み書き中だけ使います。
 * @param {string} id 作品ID
 * @returns {Object|null} 予約情報。すでに処理中なら null
 */
function reserveDoc_(id) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1500)) return null;
  try {
    const props = PropertiesService.getScriptProperties();
    const key = "AUTO_DOC_RUNNING_" + id;
    const now = Date.now();
    if (Number(props.getProperty(key)) > now) return null;
    // 強制終了で予約が残っても、次の更新を永久に止めないようにします。
    const expires = String(now + 7 * 60 * 1000);
    props.setProperty(key, expires);
    return { key, expires };
  } finally {
    lock.releaseLock();
  }
}


/** 自分が登録した予約だけを解除し、後続の処理の予約を保護します。 */
function releaseDoc_(ticket) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(5000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty(ticket.key) === ticket.expires) props.deleteProperty(ticket.key);
  } finally {
    lock.releaseLock();
  }
}
