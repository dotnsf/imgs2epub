//.  app.js
var { v4: uuidv4 } = require( 'uuid' ),
    fs = require( 'fs' ),
    fse = require( 'fs-extra' ),
    path = require( 'path' );
var archiver = require( 'archiver' );
    
require( 'dotenv' ).config();

async function imgs2epub( _title, _pages, _output_filepath ){
  return new Promise( function( resolve, reject ){
    var outputfile = fs.createWriteStream( _output_filepath );

    var uuid = uuidv4();
    var dt = new Date();
    var yyyy = dt.getFullYear();
    var mm = dt.getMonth() + 1;
    var dd = dt.getDate();
    var hh = dt.getHours();
    var nn = dt.getMinutes();
    var ss = dt.getSeconds();
    if( mm < 10 ) mm = '0' + mm;    
    if( dd < 10 ) dd = '0' + dd;    
    if( hh < 10 ) hh = '0' + hh;    
    if( nn < 10 ) nn = '0' + nn;    
    if( ss < 10 ) ss = '0' + ss;    
    var t = yyyy + '-' + mm + '-' + dd + 'T' + hh + ':' + nn + ':' + ss + 'Z';

    //. remove old directories
    fse.removeSync( 'META-INF' ); 
    fse.removeSync( 'OEBPS' ); 
    fse.removeSync( 'mimetype' ); 

    //. META-INF/
    fs.mkdirSync( 'META-INF' );

    //. OEBPS/
    fs.mkdirSync( 'OEBPS' );

    //. OEBPS/(images)
    fs.mkdirSync( 'OEBPS' + path.sep + IMAGEFOLDER );

    //. image file copy
    for( var i = 0; i < _pages.length; i ++ ){
      var filepath = _pages[i];
      fs.copyFileSync( filepath, 'OEBPS' + path.sep + filepath );
    }

    //. mimetype
    var mimetype_str = 'application/epub+zip';
    fs.writeFileSync( 'mimetype', mimetype_str );

    //. META-INF/container.xml
    var xhtml_container_xml = '<?xml version="1.0" encoding="utf-8"?>\n'
      + '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
      + '<rootfiles>\n'
      + '<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>\n'
      + '</rootfiles>\n'
      + '</container>\n';
    fs.writeFileSync( 'META-INF' + path.sep + 'container.xml', xhtml_container_xml );

    //. META-INF/com.apple.ibooks.display-options.xml
    var xhtml_ibooks_xml = '<?xml version="1.0" encoding="utf-8"?>\n'
      + '<display_options>\n'
      + '<platform name="*">\n'
      + '<option name="specified-fonts">true</option>\n'
      + '</platform>\n'
      + '</display_options>\n';
    fs.writeFileSync( 'META-INF' + path.sep + 'com.apple.ibooks.display-options.xml', xhtml_ibooks_xml );

    //. OEBPS/content.opf
    var xhtml_content_opf = '<?xml version="1.0" encoding="utf-8"?>\n'
      + '<package version="3.0" unique-identifier="BookId" xmlns="http://www.idpf.org/2007/opf">\n'
      + '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">\n'
      + '<dc:identifier id="BookId">urn:uuid:' + uuid + '</dc:identifier>\n'
      + '<dc:language>ja-JP</dc:language>\n'
      + '<dc:title>' + _title + '</dc:title>\n'
      + '<meta property="dcterms:modified">' + t + '</meta>\n'
      + '</metadata>\n'
      + '<manifest>\n'
      + '<item id="ncx" href="./toc.ncx" media-type="application/x-dtbncx+xml"/>\n'
      + '<item id="nav" href="./nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\n'
      ///+ '<item id="cover_xhtml" href="./cover.xhtml" media-type="application/xhtml+xml"/>\n';

    for( var i = 0; i < _pages.length; i ++ ){
      var filepath = _pages[i];
      var tmp = filepath.split( path.sep );
      var filename = tmp[tmp.length-1];
      //xhtml_content_opf += '<item properties="cover-image" id="' + filename + '" href="./images/' + filename + '" media-type="image/jpeg"/>\n'
      xhtml_content_opf += '<item id="' + filename + '" href="./images/' + filename + '" media-type="image/jpeg"/>\n'
      xhtml_content_opf += '<item id="' + filename + '.xhtml" href="./' + filename + '.xhtml" media-type="application/xhtml+xml"/>\n'
    }

    xhtml_content_opf += '</manifest>\n'
      + '<spine toc="ncx" page-progression-direction="rtl">\n'
      + '<itemref idref="nav" />\n'
      ///+ '<itemref idref="cover_xhtml" />\n';

    for( var i = 0; i < _pages.length; i ++ ){
      var filepath = _pages[i];
      var tmp = filepath.split( '/' );
      var filename = tmp[tmp.length-1];
      xhtml_content_opf += '<itemref idref="' + filename + '"/>\n'
      xhtml_content_opf += '<itemref idref="' + filename + '.xhtml"/>\n'
    }

    xhtml_content_opf += '</spine>\n'
      + '<guide>\n'
      + '<reference type="toc" title="' + _title + '" href="./nav.xhtml" />\n'
      ///+ '<reference type="cover" title="Cover" href="./cover.xhtml" />\n'
      + '</guide>\n'
      + '</package>\n';

    fs.writeFileSync( 'OEBPS' + path.sep + 'content.opf', xhtml_content_opf );
    
    //. toc.ncx
    var toc_ncx_xhtml = '<?xml version="1.0" encoding="utf-8"?>\n'
      + '<ncx version="2005-1" xmlns="http://www.daisy.org/z3986/2005/ncx/">\n'
      + '<head>\n'
      + '<meta name="dtb:uid" content="urn:uuid:' + uuid + '"/>\n'
      + '<meta name="dtb:depth" content="1"/>\n'
      + '<meta name="dtb:totalPageCount" content="0"/>\n'
      + '<meta name="dtb:maxPageNumber" content="0"/>\n'
      + '<meta name="cover" content="gon_jpg"/>\n'
      + '</head>\n'
      + '<docTitle>\n'
      + '<text>' + _title + '</text>\n'
      + '</docTitle>\n'
      + '<navMap>\n';

    for( var i = 0; i < _pages.length; i ++ ){
      var filepath = _pages[i];
      var tmp = filepath.split( '/' );
      var filename = tmp[tmp.length-1];
      toc_ncx_xhtml += '<navPoint id="navPoint-' + i + '">\n'
        + '<navLabel>\n' 
        + '<text>'
        + filename
        + '</text>\n'
        + '</navLabel>\n' 
        + '<content src="' + filename + '.xhtml"/>\n'
        + '</navPoint>\n';
    }

    toc_ncx_xhtml += '</navMap>\n'
      + '</ncx>\n';
    fs.writeFileSync( 'OEBPS' + path.sep + 'toc.ncx', toc_ncx_xhtml );

    //. nav.xhtml
    var nav_xhtml = '<?xml version="1.0" encoding="utf-8"?>\n'
      ///+ '<!DOCTYPE html[]>\n'
      + '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">\n'
      + '<head>\n'
      + '<meta charset="utf-8"/>\n'
      + '<title>' + _title + '</title>\n'
      + '</head>\n'
      + '<body>\n'
      + '<nav epub:type="toc" id="toc">\n'
      + '<h1 id="toc-title">' + _title + '</h1>\n'
      + '<ol class="toc">\n';

    for( var i = 0; i < _pages.length; i ++ ){
      var filepath = _pages[i];
      var tmp = filepath.split( '/' );
      var filename = tmp[tmp.length-1];
      nav_xhtml += '<li id="toc-li-' + i + '">\n'
        + '<a href="./' + filename + '.xhtml">' + filename + '</a>\n'
        + '</li>\n';
    }

    nav_xhtml += '</ol>\n'
      + '</nav>\n'
      + '<nav epub:type="landmarks" id="landmarks" hidden="hidden">\n'
      + '<ol>\n'
      + '<li>\n'
      ///+ '<a href="./cover.xhtml" epub:type="cover">Cover</a>\n'
      + '</li>\n'
      + '</ol>\n'
      + '</nav>\n'
      + '<xhtml:nav epub:type="page-list" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
      + '<xhtml:h1>List of pages</xhtml:h1>\n'
      + '<xhtml:ol>\n';

    for( var i = 0; i < _pages.length; i ++ ){
      var filepath = _pages[i];
      var tmp = filepath.split( '/' );
      var filename = tmp[tmp.length-1];
      nav_xhtml += '<xhtml:li>\n'
        + '<xhtml:a href="./' + filename + '.xhtml">' + i + '</xhtml:a>\n'
        + '</xhtml:li>\n';
    }

    nav_xhtml += '</xhtml:ol>\n'
      + '</xhtml:nav>\n'
      + '</body>\n'
      + '</html>\n';
    fs.writeFileSync( 'OEBPS' + path.sep + 'nav.xhtml', nav_xhtml );

    //. cover.xhtml
    var filepath0 = _pages[0];
    var tmp0 = filepath0.split( path.sep );
    var filename0 = tmp0[tmp0.length-1];
    var cover_xhtml = '<?xml version="1.0" encoding="utf-8"?>\n'
      + '<html class="hltr" xml:lang="ja" xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">\n'
      + '<head>\n'
      + '<meta charset="UTF-8"/>\n'
      + '<meta name="viewport" content="width=1400,height=2560"/>\n'
      + '<title>' + filename0 + '</title>\n'
      + '</head>\n'
      + '<body>\n'
      //+ 'cover<br/>\n'
      + '<img width="1400" src="./' + filepath0 + '"/>\n'
      + '</body>\n'
      + '</html>\n';
    ///fs.writeFileSync( 'OEBPS' + path.sep + 'cover.xhtml', cover_xhtml );

    //. xhtml files
    for( var i = 0; i < _pages.length; i ++ ){
      var filepath = _pages[i];
      var tmp = filepath.split( path.sep );
      var filename = tmp[tmp.length-1];

      var xhtml_file = '<?xml version="1.0" encoding="utf-8"?>\n'
        + '<html class="hltr" xml:lang="ja" xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">\n'
        + '<head>\n'
        + '<meta charset="UTF-8"/>\n'
        + '<meta name="viewport" content="width=1400,height=2560"/>\n'
        + '<title>' + filename + '</title>\n'
        + '</head>\n'
        + '<body>\n'
        //+ i + '<br/>\n'
        + '<img width="1400" src="./' + filepath + '"/>\n'
        + '</body>\n'
        + '</html>\n';

      fs.writeFileSync( 'OEBPS' + path.sep + filename + '.xhtml', xhtml_file );
    }

    //. zip
    var archive = archiver.create( 'zip', { zlib: { level: 0 } } );
    var output = fs.createWriteStream( _output_filepath );
    archive.pipe( output );

    //archive.glob( 'mimetype' );
    //archive.glob( 'META-INF/**/*' );
    //archive.glob( 'OEBPS/**/*' );
    archive.file( 'mimetype' );
    archive.directory( 'META-INF/' );
    archive.directory( 'OEBPS/' );

    archive.finalize();
    output.on( "close", function(){
      //fse.removeSync( 'META-INF' ); 
      //fse.removeSync( 'OEBPS' ); 
      //fse.removeSync( 'mimetype' ); 

      var archive_size =archive.pointer();
      console.log( 'done: #' + archive_size + 'bytes.' );

      resolve();
    });
  });
};

async function getpages( _path ){
  return new Promise( async function( resolve, reject ){
    var pages = [];
    var files = fs.readdirSync( _path, { encoding: 'utf8' } ).sort();
    for( var i = 0; i < files.length; i ++ ){
      var filename = files[i];
      if( filename != '.' && filename != '..' ){
        //var filepath = _path + path.sep + filename; 
        var filepath = _path + '/' + filename; 

        pages.push( filepath );
      }
    }

    resolve( pages );
  });
};

//. parameters
var TITLE = 'DEFAULT_TITLE' in process.env && process.env.DEFAULT_TITLE ? process.env.DEFAULT_TITLE.trim() : 'タイトル';
var IMAGEFOLDER = 'DEFAULT_IMAGEFOLDER' in process.env && process.env.DEFAULT_IMAGEFOLDER ? process.env.DEFAULT_IMAGEFOLDER.trim() : '';
var OUTPUTFILE = 'DEFAULT_OUTPUTFILE' in process.env && process.env.DEFAULT_OUTPUTFILE ? process.env.DEFAULT_OUTPUTFILE.trim() : '';
var IMAGE_WIDTH = 'DEFAULT_IMAGE_WIDTH' in process.env && process.env.DEFAULT_IMAGE_WIDTH ? process.env.DEFAULT_IMAGE_WIDTH.trim() : '1200';
IMAGE_WIDTH = parseInt( IMAGE_WIDTH );

if( process.argv.length > 2 ) IMAGEFOLDER = process.argv[2];
if( process.argv.length > 3 ) OUTPUTFILE = process.argv[3];

if( !IMAGEFOLDER || !OUTPUTFILE ){
  console.log( 'Usage: node app [IMAGEFOLDER] [OUTPUTFILE]' );
  process.exitCode = 1;
  process.exit();
}

var output_filepath = OUTPUTFILE;
var title = TITLE;

getpages( IMAGEFOLDER ).then( async function( pages ){
  imgs2epub( title, pages, output_filepath ).then( async function(){
    console.log( "done." );
  });
});

