'use strict';

// Serializadores locales: no dependen de red, del servidor ni de Excel instalado.
// XLSX: ECMA-376 SpreadsheetML (celdas inlineStr, sin fórmulas).
// SHP/SHX: ESRI Shapefile Technical Description, julio 1998.
// ZIP32 sin compresión: limita explícitamente el tamaño y conserva CRC32.
const STUDY_EXPORT_MAX_BYTES = 128 * 1024 * 1024;

function studyExportSize(size) {
    if (!Number.isSafeInteger(size) || size<0 || size>STUDY_EXPORT_MAX_BYTES) throw new Error('La exportación supera 128 MB. Reduzca la selección.');
    return size;
}

function studyExportByteLength(value) {
    if (typeof value!=='string') return studyExportSize(value?.byteLength);
    let size=0;
    for(const char of value){const code=char.codePointAt(0);size+=code<128?1:code<2048?2:code<=65535?3:4;if(size>STUDY_EXPORT_MAX_BYTES)studyExportSize(size);}
    return size;
}

function studyExportBytes(value) {
    studyExportByteLength(value);
    return typeof value === 'string' ? new TextEncoder().encode(value) : value;
}

function studyExportZip(files) {
    const entries = Object.entries(files), chunks = [], directory = [];
    if (entries.length > 65535) throw new Error('Demasiados archivos para exportar.');
    const crcTable = Uint32Array.from({length:256}, (_, value) => {
        for (let bit=0;bit<8;bit++) value=(value&1)?0xedb88320^(value>>>1):value>>>1;
        return value>>>0;
    });
    let offset=0, directoryLength=0;
    for (const [name, value] of entries) {
        const nameLength=studyExportByteLength(name), dataLength=studyExportByteLength(value);
        // Comprobar el tamaño conjunto antes de codificar cadenas o asignar buffers.
        studyExportSize(offset+directoryLength+30+nameLength+dataLength+46+nameLength+22);
        const filename=studyExportBytes(name), data=studyExportBytes(value);
        if (!ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT!==1 || !filename.length || filename.length>65535
            || name.startsWith('/') || name.split('/').includes('..')) throw new Error('Archivo de exportación no válido.');
        let crc=0xffffffff;
        for (const byte of data) crc=crcTable[(crc^byte)&255]^(crc>>>8);
        crc=(crc^0xffffffff)>>>0;
        const header=new Uint8Array(30+filename.length), h=new DataView(header.buffer);
        h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x800,true);
        h.setUint16(12,0x21,true);h.setUint32(14,crc,true);
        h.setUint32(18,data.length,true);h.setUint32(22,data.length,true);h.setUint16(26,filename.length,true);
        header.set(filename,30);
        const central=new Uint8Array(46+filename.length), c=new DataView(central.buffer);
        c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);
        c.setUint16(8,0x800,true);c.setUint16(14,0x21,true);c.setUint32(16,crc,true);
        c.setUint32(20,data.length,true);c.setUint32(24,data.length,true);c.setUint16(28,filename.length,true);
        c.setUint32(42,offset,true);central.set(filename,46);
        chunks.push(header,data);directory.push(central);
        offset+=header.length+data.length;directoryLength+=central.length;
    }
    const end=new Uint8Array(22), e=new DataView(end.buffer);
    e.setUint32(0,0x06054b50,true);e.setUint16(8,entries.length,true);e.setUint16(10,entries.length,true);
    e.setUint32(12,directoryLength,true);e.setUint32(16,offset,true);
    const result=new Uint8Array(studyExportSize(offset+directoryLength+22));let position=0;
    for (const part of [...chunks,...directory,end]) {result.set(part,position);position+=part.length;}
    return result;
}

function studyExportWkt(geometry) {
    studyValidateGeometry(geometry);
    const point=p=>p.join(' '), line=values=>'('+values.map(point).join(', ')+')';
    const polygon=rings=>'('+rings.map(line).join(', ')+')';
    const dimensions=new Set();
    const collect=value=>{if(typeof value[0]==='number')dimensions.add(value.length);else value.forEach(collect);};
    if(geometry.coordinates)collect(geometry.coordinates);
    if(dimensions.size>1)throw new Error('Una geometría mezcla coordenadas 2D y 3D. Utilice GeoJSON para conservarlas.');
    const dim=dimensions.has(3)?' Z ': ' ';
    switch (geometry.type) {
        case 'Point': return 'POINT'+dim+line([geometry.coordinates]);
        case 'MultiPoint': return 'MULTIPOINT'+dim+'('+geometry.coordinates.map(p=>'('+point(p)+')').join(', ')+')';
        case 'LineString': return 'LINESTRING'+dim+line(geometry.coordinates);
        case 'MultiLineString': return 'MULTILINESTRING'+dim+'('+geometry.coordinates.map(line).join(', ')+')';
        case 'Polygon': return 'POLYGON'+dim+polygon(geometry.coordinates);
        case 'MultiPolygon': return 'MULTIPOLYGON'+dim+'('+geometry.coordinates.map(polygon).join(', ')+')';
        case 'GeometryCollection': return 'GEOMETRYCOLLECTION ('+geometry.geometries.map(studyExportWkt).join(', ')+')';
        default: throw new Error('Geometría no admitida.');
    }
}

function studyExportValue(value) {
    return value !== null && typeof value === 'object' ? JSON.stringify(value) : value ?? '';
}

function studyExportTable(collection) {
    const keys=[...new Set(collection.features.flatMap(f=>Object.keys(f.properties||{})))].sort();
    const headers=['Registro','Identificador GeoJSON','Geometría','Longitud','Latitud','Geometría WKT',
        ...keys.map(key=>'Atributo: '+key),'Metadatos JSON'];
    const metadata=JSON.stringify(collection.metadata||{});
    const rows=collection.features.map((feature,index)=>{
        const geometry=feature.geometry;studyValidateGeometry(geometry);
        return [index+1,feature.id??'',geometry.type,
            geometry.type==='Point'?geometry.coordinates[0]:'',geometry.type==='Point'?geometry.coordinates[1]:'',
            studyExportWkt(geometry),...keys.map(key=>studyExportValue(feature.properties?.[key])),metadata];
    });
    return {headers,rows};
}

function studyCsvCell(value) {
    let text=String(studyExportValue(value));
    // Las coordenadas numéricas negativas siguen siendo números; los textos
    // que una hoja de cálculo podría ejecutar se presentan explícitamente como texto.
    if (typeof value!=='number' && /^[\s\u0000-\u001f]*[=+\-@]/u.test(text)) text="'"+text;
    return '"'+text.replace(/"/g,'""')+'"';
}

function studyCollectionCsv(collection) {
    const table=studyExportTable(collection),lines=[];let size=3;
    for(const row of [table.headers,...table.rows]){const line=row.map(studyCsvCell).join(',')+'\r\n';size=studyExportSize(size+studyExportByteLength(line));lines.push(line);}
    return '\ufeff'+lines.join('');
}

function studyExcelColumn(index) {
    let name='';for(let value=index+1;value;value=Math.floor((value-1)/26)) name=String.fromCharCode(65+(value-1)%26)+name;
    return name;
}

function studyExcelText(value) {
    // ST_Xstring: proteger secuencias literales antes de codificar controles.
    return studyXml(value.replace(/_x[\da-f]{4}_/gi,match=>'_x005F_'+match.slice(1))
        .replace(/[\u0000-\u0008\u000b-\u000e\u000f-\u001f\ufffe\uffff]/g,char=>'_x'+char.charCodeAt(0).toString(16).padStart(4,'0')+'_'));
}

function studyExcelSheet(headers,rows) {
    if (headers.length>16384 || rows.length>1048575) throw new Error('La selección supera la capacidad de una hoja Excel.');
    const end=studyExcelColumn(headers.length-1)+(rows.length+1);
    const cell=(value,column,row)=>{
        const ref=studyExcelColumn(column)+(row+1), style=row===0?' s="1"':'';
        if (typeof value==='number' && Number.isFinite(value)) return `<c r="${ref}"${style}><v>${value}</v></c>`;
        if (typeof value==='boolean') return `<c r="${ref}" t="b"${style}><v>${value?1:0}</v></c>`;
        let text=String(studyExportValue(value));
        if (text.length>32767) text=text.slice(0,32000)+'… [Contenido completo en la hoja «Datos completos»]';
        return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${studyExcelText(text)}</t></is></c>`;
    };
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        +'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        +`<dimension ref="A1:${end}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
        +'<sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="'+headers.length+'" width="25" customWidth="1"/></cols><sheetData>'
        +[headers,...rows].map((values,row)=>`<row r="${row+1}">${values.map((v,col)=>cell(v,col,row)).join('')}</row>`).join('')
        +`</sheetData><autoFilter ref="A1:${end}"/></worksheet>`;
}

function studyCollectionXlsx(collection) {
    const table=studyExportTable(collection), json=JSON.stringify(collection).replace(/[\ufffe\uffff]/g,char=>'\\u'+char.charCodeAt(0).toString(16)), parts=[];
    // Fragmentos por caracteres Unicode: nunca cortar un par sustituto.
    for (let start=0;start<json.length;) {
        let end=Math.min(start+30000,json.length);
        if (end<json.length && /[\uD800-\uDBFF]/.test(json[end-1])) end--;
        parts.push([parts.length+1,json.slice(start,end)]);
        start=end;
    }
    const sheets=[{name:'Datos',headers:table.headers,rows:table.rows},
        {name:'Metadatos',headers:['Campo','Valor'],rows:Object.entries(collection.metadata||{}).map(([k,v])=>[k,studyExportValue(v)])},
        {name:'Datos completos',headers:['Parte','GeoJSON original: concatenar las partes en orden'],rows:parts}];
    return studySheetsXlsx(sheets);
}

function studySheetsXlsx(sheets) {
    const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', ns='http://schemas.openxmlformats.org/';
    const files={
        '[Content_Types].xml':xml+`<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`+sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>',
        '_rels/.rels':xml+`<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${ns}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        'xl/workbook.xml':xml+`<workbook xmlns="${ns}spreadsheetml/2006/main" xmlns:r="${ns}officeDocument/2006/relationships"><sheets>`+sheets.map((s,i)=>`<sheet name="${studyXml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')+'</sheets></workbook>',
        'xl/_rels/workbook.xml.rels':xml+`<Relationships xmlns="${ns}package/2006/relationships">`+sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${ns}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')+`<Relationship Id="rId${sheets.length+1}" Type="${ns}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
        'xl/styles.xml':xml+`<styleSheet xmlns="${ns}spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1995DC"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
    };
    sheets.forEach((sheet,i)=>{files[`xl/worksheets/sheet${i+1}.xml`]=studyExcelSheet(sheet.headers,sheet.rows);});
    return studyExportZip(files);
}

function studyShapeBounds(points) {
    const b=[Infinity,Infinity,-Infinity,-Infinity,Infinity,-Infinity];
    for(const p of points){b[0]=Math.min(b[0],p[0]);b[1]=Math.min(b[1],p[1]);b[2]=Math.max(b[2],p[0]);b[3]=Math.max(b[3],p[1]);if(p.length===3){b[4]=Math.min(b[4],p[2]);b[5]=Math.max(b[5],p[2]);}}
    if(!Number.isFinite(b[4]))b[4]=b[5]=0;return b;
}

function studyShapeRing(ring,outer) {
    let area=0;for(let i=0;i<ring.length-1;i++)area+=ring[i][0]*ring[i+1][1]-ring[i+1][0]*ring[i][1];
    return (outer?area>0:area<0)?ring.slice().reverse():ring.slice();
}

function studyShapeParts(geometry) {
    let type,parts;
    switch(geometry.type){
        case 'Point':type=1;parts=[[geometry.coordinates]];break;
        case 'MultiPoint':type=8;parts=[geometry.coordinates];break;
        case 'LineString':type=3;parts=[geometry.coordinates];break;
        case 'MultiLineString':type=3;parts=geometry.coordinates;break;
        case 'Polygon':type=5;parts=geometry.coordinates.map((r,i)=>studyShapeRing(r,i===0));break;
        case 'MultiPolygon':type=5;parts=geometry.coordinates.flatMap(p=>p.map((r,i)=>studyShapeRing(r,i===0)));break;
        default:throw new Error('Geometría no admitida por Shapefile.');
    }
    const points=parts.flat(), z=points.some(p=>p.length===3);
    if(z&&points.some(p=>p.length!==3))throw new Error('Una geometría mezcla coordenadas 2D y 3D. Utilice GeoJSON para conservarlas.');
    return {type:z?type+10:type,base:type,z,parts,points,bounds:studyShapeBounds(points)};
}

function studyShapeRecordLength(shape) {
    const {base,z,parts,points}=shape;
    return studyExportSize(base===1?(z?36:20):(base===8?40:44+4*parts.length)+16*points.length+(z?32+16*points.length:0));
}

function studyShapeRecord(shape) {
    const {base,z,type,parts,points,bounds}=shape, n=points.length;
    const size=studyShapeRecordLength(shape);
    const bytes=new Uint8Array(size), view=new DataView(bytes.buffer);view.setInt32(0,type,true);
    if(base===1){view.setFloat64(4,points[0][0],true);view.setFloat64(12,points[0][1],true);if(z){view.setFloat64(20,points[0][2],true);view.setFloat64(28,-1e39,true);}return bytes;}
    bounds.slice(0,4).forEach((v,i)=>view.setFloat64(4+8*i,v,true));let offset;
    if(base===8){view.setInt32(36,n,true);offset=40;}
    else{view.setInt32(36,parts.length,true);view.setInt32(40,n,true);offset=44;let index=0;for(const part of parts){view.setInt32(offset,index,true);offset+=4;index+=part.length;}}
    for(const p of points){view.setFloat64(offset,p[0],true);view.setFloat64(offset+8,p[1],true);offset+=16;}
    if(z){view.setFloat64(offset,bounds[4],true);view.setFloat64(offset+8,bounds[5],true);offset+=16;for(const p of points){view.setFloat64(offset,p[2],true);offset+=8;}view.setFloat64(offset,-1e39,true);view.setFloat64(offset+8,-1e39,true);offset+=16;for(let i=0;i<n;i++){view.setFloat64(offset,-1e39,true);offset+=8;}}
    return bytes;
}

function studyShapeFiles(records) {
    const shapes=records.map(r=>r.shape);
    const length=shapes.reduce((sum,shape)=>studyExportSize(sum+8+studyShapeRecordLength(shape)),100);
    const payloads=shapes.map(studyShapeRecord),bounds=studyShapeBounds(shapes.flatMap(s=>s.points));
    const header=size=>{const bytes=new Uint8Array(studyExportSize(size)),view=new DataView(bytes.buffer);view.setInt32(0,9994);view.setInt32(24,size/2);view.setInt32(28,1000,true);view.setInt32(32,shapes[0].type,true);bounds.forEach((v,i)=>view.setFloat64(36+i*8,v,true));view.setFloat64(84,-1e39,true);view.setFloat64(92,-1e39,true);return bytes;};
    const shp=header(length),shx=header(100+8*records.length),s=new DataView(shp.buffer),x=new DataView(shx.buffer);let offset=100;
    payloads.forEach((payload,i)=>{s.setInt32(offset,i+1);s.setInt32(offset+4,payload.length/2);shp.set(payload,offset+8);x.setInt32(100+i*8,offset/2);x.setInt32(104+i*8,payload.length/2);offset+=8+payload.length;});
    return {shp,shx};
}

function studyDbfDecimal(value) {
    const text=String(value);if(!/e/i.test(text))return text;
    const [mantissa,exponentText]=text.toLowerCase().split('e'),negative=mantissa[0]==='-',absolute=negative?mantissa.slice(1):mantissa;
    const dot=absolute.indexOf('.'),digits=absolute.replace('.',''),place=(dot<0?absolute.length:dot)+Number(exponentText);
    return (negative?'-':'')+(place<=0?'0.'+'0'.repeat(-place)+digits:place>=digits.length?digits+'0'.repeat(place-digits.length):digits.slice(0,place)+'.'+digits.slice(place));
}

function studyDbf(records,propertyKeys) {
    const rows=records.map(r=>[r.index+1,r.part,r.feature.id??'',r.feature.geometry.type,...propertyKeys.map(k=>r.feature.properties?.[k]??null)]);
    const keys=['registro','parte','identificador_geojson','tipo_geometria',...propertyKeys], names=new Set(), omitted=[];
    if(keys.length>255)throw new Error('La capa tiene demasiados atributos para Shapefile. Utilice GeoJSON o Excel.');
    const fields=keys.map((key,index)=>{
        let stem=key.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9_]/g,'_').toUpperCase();
        if(!/^[A-Z_]/.test(stem))stem='F_'+stem;stem=stem.slice(0,10)||'CAMPO';
        let name=stem,serial=1;while(names.has(name)){const suffix='_'+(++serial);name=stem.slice(0,10-suffix.length)+suffix;}names.add(name);
        const values=rows.map(r=>r[index]).filter(v=>v!==null&&v!=='');let type='C',decimals=0,length=1;
        if(values.length&&values.every(v=>typeof v==='boolean')){type='L';length=1;}
        else if(values.length&&values.every(v=>typeof v==='number'&&Number.isFinite(v))){
            const decimal=values.map(studyDbfDecimal);decimals=decimal.reduce((max,v)=>Math.max(max,(v.split('.')[1]||'').length),0);length=decimal.reduce((max,v)=>Math.max(max,v.length),1);
            if(decimals<=15&&length<=20){type='N';length=Math.max(length,decimals+2);}else{length=1;decimals=0;}
        }
        if(type==='C')length=Math.min(254,values.reduce((max,v)=>Math.max(max,studyExportBytes(String(studyExportValue(v))).length),24));
        return {name,key,index,type,length,decimals};
    });
    const headerLength=33+32*fields.length,recordLength=1+fields.reduce((sum,f)=>sum+f.length,0),total=headerLength+recordLength*rows.length+1;
    if(recordLength>65535||total>STUDY_EXPORT_MAX_BYTES)throw new Error('La tabla supera la capacidad de Shapefile.');
    const bytes=new Uint8Array(total),view=new DataView(bytes.buffer),date=new Date();bytes[0]=3;bytes[1]=date.getUTCFullYear()-1900;bytes[2]=date.getUTCMonth()+1;bytes[3]=date.getUTCDate();
    view.setUint32(4,rows.length,true);view.setUint16(8,headerLength,true);view.setUint16(10,recordLength,true);
    fields.forEach((field,i)=>{const p=32+i*32;bytes.set(studyExportBytes(field.name),p);bytes[p+11]=field.type.charCodeAt(0);bytes[p+16]=field.length;bytes[p+17]=field.decimals;});bytes[headerLength-1]=13;
    rows.forEach((row,rowIndex)=>{
        let offset=headerLength+rowIndex*recordLength;bytes[offset++]=32;
        for(const field of fields){const value=row[field.index];let text=value===null?'':field.type==='L'?(value?'T':'F'):field.type==='N'?studyDbfDecimal(value):String(studyExportValue(value));
            let encoded=studyExportBytes(text);
            if(encoded.length>field.length){text='[ver datos.geojson]';encoded=studyExportBytes(text);omitted.push({registro:row[0],parte:row[1],campo:field.name,atributo:field.key});}
            bytes.fill(32,offset,offset+field.length);bytes.set(encoded,offset+(field.type==='N'?field.length-encoded.length:0));offset+=field.length;
        }
    });bytes[total-1]=26;
    return {bytes,fields:fields.map(({name,key,index,type})=>({campo:name,origen:index<4?'control':'propiedad',nombre_original:key,tipo:type})),omitted};
}

function studyCollectionShapefile(collection) {
    const groups=new Map();
    collection.features.forEach((feature,index)=>{
        studyValidateGeometry(feature.geometry);let part=0;
        const append=geometry=>{if(geometry.type==='GeometryCollection'){geometry.geometries.forEach(append);return;}
            const shape=studyShapeParts(geometry),key=shape.type;if(!groups.has(key))groups.set(key,[]);
            groups.get(key).push({feature,index,part:++part,shape});};append(feature.geometry);
    });
    if(!groups.size)throw new Error('No hay geometrías para exportar.');
    const files={'datos.geojson':JSON.stringify(collection)},dictionary=[];
    const labels={1:'puntos',8:'multipuntos',3:'lineas',5:'poligonos'};
    const prj='GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
    for(const records of groups.values()){
        const shape=records[0].shape,name=labels[shape.base]+(shape.z?'_3d':''),geometries=studyShapeFiles(records);
        const keys=[...new Set(records.flatMap(r=>Object.keys(r.feature.properties||{})))].sort(),dbf=studyDbf(records,keys);
        files[name+'.shp']=geometries.shp;files[name+'.shx']=geometries.shx;files[name+'.dbf']=dbf.bytes;files[name+'.prj']=prj;files[name+'.cpg']='UTF-8';
        dictionary.push({archivo:name,registros:records.length,campos:dbf.fields,valores_en_geojson:dbf.omitted});
    }
    files['campos.json']=JSON.stringify({crs:'EPSG:4326',archivos:dictionary},null,2);
    files['LEEME.txt']='PLATAFORMA VIAL - EXPORTACION SHAPEFILE\r\n\r\nExtraiga el ZIP completo antes de abrir los .shp en su GIS.\r\nCoordenadas WGS84 (EPSG:4326), longitud/latitud en grados.\r\nLos archivos se separan por tipo de geometria y presencia de Z.\r\nREGISTRO corresponde a la posicion (desde 1) en datos.geojson. PARTE distingue componentes de una coleccion geometrica; no son nuevas detecciones.\r\nLos anillos se orientan segun la especificacion Shapefile sin cambiar sus vertices.\r\nDBF limita los nombres a 10 caracteres y el texto a 254 bytes. campos.json conserva los nombres originales e identifica valores largos remitidos a datos.geojson.\r\nEl archivo datos.geojson conserva TODOS los atributos, geometria original, revisiones y metadatos completos, sin recortar.\r\nLa posicion de la camara no equivale a una posicion medida del elemento: se conserva la referencia de cada fuente.\r\n';
    return studyExportZip(files);
}

function studyLayerExportPayload(collection,format) {
    let payload;
    switch(format){
        case 'geojson':payload={data:JSON.stringify(collection),mime:'application/geo+json;charset=utf-8',extension:'geojson'};break;
        case 'kml':payload={data:studyCollectionKml(collection),mime:'application/vnd.google-earth.kml+xml;charset=utf-8',extension:'kml'};break;
        case 'csv':payload={data:studyCollectionCsv(collection),mime:'text/csv;charset=utf-8',extension:'csv'};break;
        case 'xlsx':payload={data:studyCollectionXlsx(collection),mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',extension:'xlsx'};break;
        case 'shp':payload={data:studyCollectionShapefile(collection),mime:'application/zip',extension:'zip'};break;
        default:throw new Error('Formato GIS no admitido.');
    }
    studyExportByteLength(payload.data);
    return payload;
}

// Este mismo archivo está disponible en la plataforma y en el paquete sin conexión.
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
    importScripts('study-exports.js');
    let combined;
    self.onmessage = ({data}) => {
        try {
            if (!combined) combined = data.collection;
            else combined.features.push(...data.collection.features);
            if (!data.last) { self.postMessage({next:true}); return; }
            const payload = studyLayerExportPayload(combined, 'xlsx');
            self.postMessage(payload, [payload.data.buffer]);
        } catch (error) {
            self.postMessage({error:error.message || 'No se pudo preparar el Excel.'});
        }
    };
}
