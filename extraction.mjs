import {strToU8,zipSync} from 'fflate';
import {fixedSubtotalCents} from './analytics.mjs';

// Define as colunas do resumo de contratos com correspondências.
export const extractionHeaders=[
 'Número do contrato','Texto ICJ','Site','Escopo Geral','Valor Fixado','Moeda',
 'Palavras-chave encontradas','Correspondências por campo','Valor no subtotal (BRL)'
];

// Reúne os termos encontrados por campo e monta a linha do resumo.
export function extractionValues(contract){
 const terms=new Set();
 const fields=new Map();
 for(const {term,field} of contract.keywordMatches){
  terms.add(term);
  if(!fields.has(field)) fields.set(field,[]);
  fields.get(field).push(term);
 }
 const subtotal=fixedSubtotalCents(contract);
 return [
  contract.id,contract.textoIcj.join('\n'),contract.site.join('\n'),contract.geralScope.join('\n'),
  contract.fixedValue,contract.currency||'BRL',[...terms].sort().join(', '),
  [...fields].map(([field,matches])=>field+': '+matches.join(', ')).join('\n'),
  subtotal===null?null:subtotal/100
 ];
}

// Remove caracteres inválidos em XML e escapa os que têm significado na marcação.
const escapes={'&':'&amp;','<':'&lt;','>':'&gt;'};
const xml=value=>value.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,'')
 .replace(/[&<>]/g,char=>escapes[char]);

// Converte o índice de base zero em uma coluna do Excel, como A, Z ou AA.
function columnName(index){
 let name='';
 for(let n=index+1;n;n=Math.floor((n-1)/26)) name=String.fromCharCode(65+(n-1)%26)+name;
 return name;
}
// Mantém números como células numéricas e grava o restante como texto, respeitando o limite do Excel.
function worksheetRow(number,values){
 const cells=values.map((value,index)=>{
  const ref=columnName(index)+number;
  if(value==null) return '';
  if(Number.isFinite(value)) return '<c r="'+ref+'" s="1"><v>'+value+'</v></c>';
  return '<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+xml(String(value).slice(0,32767))+'</t></is></c>';
 });
 return '<row r="'+number+'">'+cells.join('')+'</row>';
}

// Gera o XLSX com as linhas originais do Export e a origem de cada correspondência.
export function exportExtraction(contracts,headers){
 const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const pkg='http://schemas.openxmlformats.org/package/2006/relationships';
 const sheets=[
  {name:'Export',rows:[headers,...contracts.flatMap(contract=>contract.exportRows)]},
  {name:'Correspondências',rows:[
   ['Número do contrato','Palavra-chave','Célula de origem','Site associado','Origem do site','Campo encontrado','Trecho'],
   ...contracts.flatMap(contract=>contract.keywordMatches.map(hit=>[
    contract.id,hit.original,hit.cell,hit.site,hit.site?'Cadastro da palavra-chave':'',hit.field,hit.snippet
   ]))
  ]}
 ];
 const worksheetPath=index=>'xl/worksheets/sheet'+(index+1)+'.xml';
 const worksheetOverrides=sheets.map((_,i)=>'<Override PartName="/'+worksheetPath(i)+'" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('');
 // Declara as partes Open XML e os relacionamentos que o Excel usa para localizar cada aba.
 const parts={
  '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+worksheetOverrides+'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
  '_rels/.rels':'<Relationships xmlns="'+pkg+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  'xl/workbook.xml':'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><bookViews><workbookView/></bookViews><sheets>'+
   sheets.map(({name},i)=>'<sheet name="'+name+'" sheetId="'+(i+1)+'" r:id="sheet'+(i+1)+'"/>').join('')+'</sheets></workbook>',
  'xl/_rels/workbook.xml.rels':'<Relationships xmlns="'+pkg+'">'+
   sheets.map((_,i)=>'<Relationship Id="sheet'+(i+1)+'" Type="'+rel+'/worksheet" Target="'+worksheetPath(i).slice(3)+'"/>').join('')+
   '<Relationship Id="styles" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>',
  'xl/styles.xml':'<styleSheet xmlns="'+ns+'"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" numFmtId="4" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
 };
 // Congela o cabeçalho e aplica o filtro automático ao intervalo de dados de cada aba.
 for(const [index,{rows}] of sheets.entries()){
  parts[worksheetPath(index)]='<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'+
   '<sheetData>'+rows.map((values,i)=>worksheetRow(i+1,values)).join('')+'</sheetData><autoFilter ref="A1:'+columnName(rows[0].length-1)+rows.length+'"/></worksheet>';
 }
 return zipSync(Object.fromEntries(Object.entries(parts).map(([path,content])=>[path,strToU8(content)])));
}
