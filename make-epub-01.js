/**
 * 画像フォルダから「1画像=1ページ」のEPUBを生成するスクリプト
 * 依存: archiver
 *
 * 使い方:
 *   node make-epub.js <imageDir> -o output.epub --title "タイトル" --author "著者" --lang ja
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const archiver = require('archiver');
const crypto = require('crypto');

function parseArgs(argv) {
  const args = { imageDir: null, out: null, title: null, author: null, lang: 'ja', rtl: false, spread: 'auto', layout: 'reflowable', pair: false };
  const rest = argv.slice(2);
  if (rest.length === 0) return args;

  // 最初の非ハイフン引数を imageDir と見なす
  if (rest[0] && !rest[0].startsWith('-')) {
    args.imageDir = rest[0];
  }
  for (let i = 1; i < rest.length; i++) {
    const k = rest[i];
    if (k === '-o' || k === '--out') { args.out = rest[++i]; continue; }
    if (k === '--title') { args.title = rest[++i]; continue; }
    if (k === '--author') { args.author = rest[++i]; continue; }
    if (k === '--lang') { args.lang = rest[++i]; continue; }

    // parseArgs に追加
    if (k === '--rtl') { args.rtl = true; continue; }                 // 右綴じ
    if (k === '--spread') { args.spread = rest[++i]; continue; }      // auto|landscape|none|both|portrait
    if (k === '--layout') { args.layout = rest[++i]; continue; }      // reflowable|pre-paginated
    if (k === '--pair') { args.pair = true; continue; }               // 1=右 2=左 … と交互に page-spread 指定
  }

  return args;
}

function isImageFile(file) {
  const ext = path.extname(file).toLowerCase();
  return ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg'].includes(ext);
}

function mediaTypeForExt(ext) {
  const e = ext.toLowerCase();
  if (e === '.jpg' || e === '.jpeg') return 'image/jpeg';
  if (e === '.png') return 'image/png';
  if (e === '.gif') return 'image/gif';
  if (e === '.webp') return 'image/webp';
  if (e === '.bmp') return 'image/bmp';
  if (e === '.svg') return 'image/svg+xml';
  // 既知以外はバイナリにフォールバック（非推奨）
  return 'application/octet-stream';
}

function pad(num, width = 4) {
  return String(num).padStart(width, '0');
}

function xhtmlPage({ lang, index, imgHref, pageTitle }) {
  // EPUB3（XHTML シリアライゼーション）
  // ビューワ依存を避けるため、vw/vh ではなく 100% レイアウトを使用
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}" lang="${lang}">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(pageTitle)}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <style>
    html, body { margin: 0; padding: 0; height: 100%; }
    .wrap { display: flex; align-items: center; justify-content: center; height: 100%; }
    img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
  </style>
</head>
<body>
  <div class="wrap">
    <img src="${imgHref}" alt="${escapeXml(pageTitle)}"/>
  </div>
</body>
</html>`;
}

function navXhtml({ lang, items }) {
  // items: { href, label }[]
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${lang}" lang="${lang}">
<head>
  <meta charset="UTF-8"/>
  <title>目次</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h2>目次</h2>
    <ol>
      ${items.map(it => `      <li><a href="${it.href}">${escapeXml(it.label)}</a></li>`).join('\n')}
    </ol>
  </nav>
</body>
</html>`;
}

function contentOpf({ uuid, lang, title, author, pages, images, rtl, spread, layout }) {
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  // 既定値
  const spreadVal = spread || 'auto';                // auto|landscape|none|both|portrait
  const layoutVal = layout || 'reflowable';          // reflowable|pre-paginated

  // manifest 用の <item> 生成（元の your code を置き換え）
  const manifestItems = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    ...pages.map(p => `<item id="${p.id}" href="${p.href}" media-type="application/xhtml+xml"/>`),
    ...images.map((img, i) => {
      const props = img.isCover ? ` properties="cover-image"` : '';
      return `<item id="${img.id}" href="${img.href}" media-type="${img.mediaType}"${props}/>`;
    }),
  ].join('\n    ');

  // spine 用の <itemref> 生成（page-spread-* を含めるかは後述）
  const spineItems = pages.map(p => {
    const props = p.properties ? ` properties="${p.properties.join(' ')}"` : '';
    return `<itemref idref="${p.id}"${props}/>`;
  }).join('\n    ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${lang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:rendition="http://www.idpf.org/vocab/rendition/#" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="pub-id">urn:uuid:${uuid}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>${lang}</dc:language>
    ${author ? `<dc:creator>${escapeXml(author)}</dc:creator>` : ''}
    <meta property="dcterms:modified">${modified}</meta>

    <!-- 見開き・レイアウト方針 -->
    <meta property="rendition:spread">${spreadVal}</meta>
    <meta property="rendition:layout">${layoutVal}</meta>
  </metadata>
  <manifest>
    ${manifestItems}
  </manifest>
  <spine${rtl ? ' page-progression-direction="rtl"' : ''}>
    ${spineItems}
  </spine>
</package>`;
}

function containerXml() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0"
  xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
}

function escapeXml(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

async function buildEpub({ imageDir, out, title, author, lang, rtl, spread, layout, pair }) {
  // 入力チェック
  const stat = await fsp.stat(imageDir).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`画像ディレクトリが見つかりません: ${imageDir}`);
  }

  // 画像ファイルの収集＆自然順ソート
  const entries = await fsp.readdir(imageDir);
  const imageFiles = entries
    .filter(isImageFile)
    .sort((a, b) => a.localeCompare(b, 'ja', { numeric: true, sensitivity: 'base' }));

  if (imageFiles.length === 0) {
    throw new Error('画像ファイルが見つかりませんでした。対応拡張子: jpg, jpeg, png, gif, webp, bmp, svg');
  }

  // メタ設定
  const baseName = path.basename(path.resolve(imageDir));
  const bookTitle = title || baseName;
  const bookAuthor = author || '';
  const bookLang = lang || 'ja';
  const uuid = crypto.randomUUID();

  // 出力パス
  const outPath = out || `${baseName}.epub`;

  // EPUB 内のパス（OEBPS 内に格納）
  const pages = [];
  const images = [];

  // 連番でファイル名を生成
  for (let i = 0; i < imageFiles.length; i++) {
    const ext = path.extname(imageFiles[i]);
    const imgId = `img${i + 1}`;
    const imgName = `img${pad(i + 1)}${ext.toLowerCase()}`;
    const imgHref = `images/${imgName}`;
    const mediaType = mediaTypeForExt(ext);
    const isCover = i === 0;

    images.push({ id: imgId, href: imgHref, mediaType, isCover });

    const pageId = `p${i + 1}`;
    const pageName = `page${pad(i + 1)}.xhtml`;
    const pageHref = `pages/${pageName}`;

    // 見開きの左右指定（--pair 指定時のみ付与）
    // rtl（右綴じ）の場合：1ページ目=右、2=左、3=右… ／ ltr の場合は 1=左、2=右… にしたいなど調整可
    const properties = [];
    if (pair) {
      const isOdd = (i + 1) % 2 === 1;
      if (rtl) {
        properties.push(isOdd ? 'page-spread-right' : 'page-spread-left');
      } else {
        properties.push(isOdd ? 'page-spread-left' : 'page-spread-right');
      }
    }

    pages.push({ id: pageId, href: pageHref });
  }

  // 目次（nav.xhtml）の項目
  const navItems = imageFiles.map((fname, i) => {
    const pageName = `page${pad(i + 1)}.xhtml`;
    return { href: `pages/${pageName}`, label: fname };
  });

  // アーカイブ準備
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', resolve);
    output.on('error', reject);
    archive.on('error', reject);

    archive.pipe(output);

    // 1) mimetype（先頭・非圧縮がEPUB仕様）
    archive.append('application/epub+zip', { name: 'mimetype', store: true });

    // 2) META-INF/container.xml
    archive.append(containerXml(), { name: 'META-INF/container.xml' });

    // 3) OEBPS/nav.xhtml
    archive.append(navXhtml({ lang: bookLang, items: navItems }), { name: 'OEBPS/nav.xhtml' });

    // 4) OEBPS/pages/*.xhtml
    for (let i = 0; i < imageFiles.length; i++) {
      const label = imageFiles[i];
      const pageName = `page${pad(i + 1)}.xhtml`;
      const imgName = `img${pad(i + 1)}${path.extname(imageFiles[i]).toLowerCase()}`;
      const page = xhtmlPage({
        lang: bookLang,
        index: i + 1,
        imgHref: `../images/${imgName}`,
        pageTitle: label,
      });
      archive.append(page, { name: `OEBPS/pages/${pageName}` });
    }

    // 5) OEBPS/images/*（元画像をコピー）
    for (let i = 0; i < imageFiles.length; i++) {
      const srcFile = path.join(imageDir, imageFiles[i]);
      const destName = `img${pad(i + 1)}${path.extname(imageFiles[i]).toLowerCase()}`;
      archive.file(srcFile, { name: `OEBPS/images/${destName}` });
    }

    // 6) OEBPS/content.opf
    const opf = contentOpf({
      uuid,
      lang: bookLang,
      title: bookTitle,
      author: bookAuthor,
      pages,
      images,
      rtl,
      spread,
      layout,
    });
    archive.append(opf, { name: 'OEBPS/content.opf' });

    archive.finalize();
  });

  return { outPath, count: imageFiles.length, title: bookTitle };
}

async function main() {
  try {
    const args = parseArgs(process.argv);
    if (!args.imageDir) {
      console.error('使い方: node make-epub.js <imageDir> -o output.epub --title "タイトル" --author "著者" --lang ja');
      process.exit(1);
    }
    const result = await buildEpub(args);
    console.log(`✅ EPUB 生成完了: ${result.outPath}`);
    console.log(`   画像枚数: ${result.count}`);
    console.log(`   タイトル: ${result.title}`);
  } catch (err) {
    console.error('❌ エラー:', err.message);
    process.exit(1);
  }
};

main().then( function(){
  console.log( "done." );
});
