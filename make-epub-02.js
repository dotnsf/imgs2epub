#!/usr/bin/env node
/**
 * make-epub.js
 * 指定フォルダ内の画像を 1画像=1ページとして EPUB3 (固定レイアウト) を生成。
 * 2ページ見開き用に page-spread-left/right を交互に設定。
 *
 * 依存: npm i yazl
 */

const fs = require("fs");
const path = require("path");
const { ZipFile } = require("yazl");
const { randomUUID } = require("crypto");

// ---- 簡易CLI引数パース -------------------------------------------------------
const args = process.argv.slice(2);
const getArg = (name, fallback = undefined) => {
  const i = args.findIndex(a => a === `--${name}` || a.startsWith(`--${name}=`));
  if (i === -1) return fallback;
  const a = args[i];
  const eq = a.indexOf("=");
  if (eq !== -1) return a.slice(eq + 1);
  const next = args[i + 1];
  if (!next || next.startsWith("--")) return true; // フラグ型
  return next;
};

const SRC_DIR = getArg("src") || "./images";
const OUT_PATH = getArg("out") || "./book.epub";
const TITLE = getArg("title") || "My Image Book";
const AUTHOR = getArg("author") || "Unknown";
const LANG = getArg("lang") || "ja";
const RTL = String(getArg("rtl", "true")).toLowerCase() === "true"; // 既定: RTL
const PAD_BLANK = String(getArg("pad-blank", "false")).toLowerCase() === "true"; // 奇数終わりを白紙で偶数に
const VIEW_W = parseInt(getArg("width", "1200"), 10);
const VIEW_H = parseInt(getArg("height", "1600"), 10);
// 見開きポリシー: auto | none | landscape | both
const SPREAD = getArg("spread", "landscape"); // 横向き時見開きが一般的。強制なら both

// ---- 設定とユーティリティ ----------------------------------------------------
const IMG_EXTS = [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"];
const mediaTypeOf = (ext) => {
  const e = ext.toLowerCase();
  if (e === ".jpg" || e === ".jpeg") return "image/jpeg";
  if (e === ".png") return "image/png";
  if (e === ".gif") return "image/gif";
  if (e === ".webp") return "image/webp";
  if (e === ".bmp") return "image/bmp";
  return "application/octet-stream";
};

// 自然順ソート（"2" < "10" ではなく、"2" < "10" になる）
const naturalCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

const nowIsoNoMs = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getMilliseconds()).toISOString().replace(/\.\d{3}Z$/, "Z");
};

// XHTML（画像1枚ページ）生成
const pageXhtml = ({ index, filename, lang, viewW, viewH }) => `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="${lang}">
<head>
<meta charset="utf-8"/>
<title>Page ${index}</title>
<meta name="viewport" content="width=${viewW},height=${viewH}"/>
<link rel="stylesheet" type="text/css" href="../Styles/style.css"/>
</head>
<body>
  <div class="page">
    <img src="../Images/${filename}" alt="page ${index}"/>
  </div>
</body>
</html>`;

// スタイル（画像をページいっぱいに収める）
const styleCss = `html, body, .page { margin: 0; padding: 0; width: 100%; height: 100%; }
.page { display: flex; align-items: center; justify-content: center; background: #fff; }
img { width: 100%; height: 100%; object-fit: contain; }`;

// nav.xhtml（目次）
const navXhtml = ({ lang, items }) => `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}">
<head><meta charset="utf-8"/><title>Table of Contents</title></head>
<body>
<nav epub:type="toc" id="toc">
  <ol>
    ${items.map((it, i) => `<li><a href="Text/${it}">Page ${i + 1}</a></li>`).join("\n    ")}
  </ol>
</nav>
</body>
</html>`;

// OPF（EPUB 3 固定レイアウト + 見開き設定 + RTL/LTR）
const contentOpf = ({ uuid, title, author, lang, modified, items, images, rtl, spread }) => `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="pub-id" version="3.0"
  prefix="rendition: http://www.idpf.org/vocab/rendition/#">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">urn:uuid:${uuid}</dc:identifier>
    <meta property="dcterms:modified">${modified}</meta>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>${escapeXml(lang)}</dc:language>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <meta property="rendition:layout">pre-paginated</meta>
    <meta property="rendition:orientation">auto</meta>
    <meta property="rendition:spread">${escapeXml(spread)}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="Styles/style.css" media-type="text/css"/>
    ${items.map((it, i) => `<item id="p${i + 1}" href="Text/${it}" media-type="application/xhtml+xml"/>`).join("\n    ")}
    ${images.map((im) => `<item id="${im.id}" href="Images/${im.file}" media-type="${im.type}"${im.isCover ? ' properties="cover-image"' : ""}/>`).join("\n    ")}
  </manifest>
  <spine page-progression-direction="${rtl ? "rtl" : "ltr"}">
    ${items.map((_, i) => {
      // 1ページ目を右（recto）に配置し、以後左右交互にする
      const prop = (i % 2 === 0) ? "page-spread-right" : "page-spread-left";
      return `<itemref idref="p${i + 1}" properties="${prop}"/>`;
    }).join("\n    ")}
  </spine>
</package>`;

// container.xml
const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0"
  xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

function escapeXml(s) {
  return String(s).replace(/[<>&'"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[c]));
}

// ---- 画像収集 ---------------------------------------------------------------
if (!fs.existsSync(SRC_DIR) || !fs.statSync(SRC_DIR).isDirectory()) {
  console.error(`ERROR: --src "${SRC_DIR}" が見つからないかディレクトリではありません。`);
  process.exit(1);
}

let files = fs.readdirSync(SRC_DIR)
  .filter(f => IMG_EXTS.includes(path.extname(f).toLowerCase()))
  .sort(naturalCompare);

if (files.length === 0) {
  console.error(`ERROR: 画像が見つかりませんでした（対応拡張子: ${IMG_EXTS.join(", ")}）。`);
  process.exit(1);
}

// 必要に応じ白紙ページを追加（偶数枚に）
const needPad = (files.length % 2 === 1) && PAD_BLANK;
if (needPad) {
  files.push(null); // null は白紙ページ扱い
}

// ---- EPUB 作成（ZIP 直書き） -------------------------------------------------
const zip = new ZipFile();

// mimetype は先頭かつ非圧縮で格納
zip.addBuffer(Buffer.from("application/epub+zip", "utf8"), "mimetype", { compress: false });

// META-INF/container.xml
zip.addBuffer(Buffer.from(containerXml, "utf8"), "META-INF/container.xml");

// 画像項目とページ項目を構築
const uuid = randomUUID();
const modified = nowIsoNoMs();

// OEBPS/Styles/style.css
zip.addBuffer(Buffer.from(styleCss, "utf8"), "OEBPS/Styles/style.css");

// XHTML ページを作成
const pageFiles = [];
const imageItems = [];
let coverImageId = null;

files.forEach((f, i) => {
  const pageIndex = i + 1;
  const pageFileName = `page-${pageIndex}.xhtml`;
  pageFiles.push(pageFileName);

  if (f === null) {
    // 白紙ページ
    const blank = `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="${LANG}">
<head>
<meta charset="utf-8"/>
<title>Blank</title>
<meta name="viewport" content="width=${VIEW_W},height=${VIEW_H}"/>
<link rel="stylesheet" type="text/css" href="../Styles/style.css"/>
</head>
<body>
  <div class="page"></div>
</body>
</html>`;
    zip.addBuffer(Buffer.from(blank, "utf8"), `OEBPS/Text/${pageFileName}`);
  } else {
    // 画像ページ
    const xhtml = pageXhtml({
      index: pageIndex,
      filename: f,
      lang: LANG,
      viewW: VIEW_W,
      viewH: VIEW_H,
    });
    zip.addBuffer(Buffer.from(xhtml, "utf8"), `OEBPS/Text/${pageFileName}`);

    // 画像ファイル本体
    const srcPath = path.join(SRC_DIR, f);
    const id = `img${pageIndex}`;
    const type = mediaTypeOf(path.extname(f));
    const isCover = (pageIndex === 1); // 先頭画像をカバー扱い
    if (isCover) coverImageId = id;
    imageItems.push({ id, file: f, type, isCover });

    // ZIPに格納
    zip.addFile(srcPath, `OEBPS/Images/${f}`);
  }
});

// nav.xhtml
zip.addBuffer(Buffer.from(navXhtml({ lang: LANG, items: pageFiles }), "utf8"), "OEBPS/nav.xhtml");

// content.opf
zip.addBuffer(Buffer.from(contentOpf({
  uuid,
  title: TITLE,
  author: AUTHOR,
  lang: LANG,
  modified,
  items: pageFiles,
  images: imageItems,
  rtl: RTL,
  spread: SPREAD,
}), "utf8"), "OEBPS/content.opf");

// 出力
const outDir = path.dirname(OUT_PATH);
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

zip.outputStream.pipe(fs.createWriteStream(OUT_PATH))
  .on("close", () => {
    console.log(`Done: ${OUT_PATH}`);
    console.log(`Pages: ${pageFiles.length} (images: ${files.filter(f => f !== null).length}${needPad ? ", +blank" : ""})`);
    console.log(`Direction: ${RTL ? "RTL（右→左）" : "LTR（左→右）"}, Spread: ${SPREAD}, Viewport: ${VIEW_W}x${VIEW_H}`);
  });

zip.end();
