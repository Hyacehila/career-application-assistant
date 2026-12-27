// Parsing runs in a short-lived worker, separate from the application controller.
// A document provides bytes, never a URL, command, or path to additional files.
import { parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import WordExtractor from 'word-extractor';
import { getDocumentProxy } from 'unpdf';

async function readPdf(bytes){
  const pdf=await getDocumentProxy(new Uint8Array(bytes),{useWasm:false,isEvalSupported:false,verbosity:0});
  try{
    if(pdf.numPages>40)return {error:'pages'};
    const pages=[];
    for(let number=1;number<=pdf.numPages;number++){
      const page=await pdf.getPage(number);
      const {items}=await page.getTextContent();
      let text='';
      for(const item of items){
        if(typeof item.str!=='string')continue;
        text+=item.str;
        if(item.hasEOL)text+='\n';
      }
      pages.push(text.trim());
      page.cleanup();
    }
    return {pages};
  }finally{await pdf.loadingTask.destroy();}
}

async function parse(){
  const {file,type}=workerData;
  const data=await readFile(file);
  if(type==='.pdf'){
    if(!data.subarray(0,1024).includes('%PDF-'))return {error:'format'};
    return readPdf(data);
  }
  if(type==='.md' || type==='.markdown'){
    const text=new TextDecoder('utf-8',{fatal:true}).decode(data);
    return text.includes('\0')?{error:'format'}:{pages:[text]};
  }
  if(!['.doc','.docx'].includes(type))return {error:'format'};
  const document=await new WordExtractor().extract(data);
  const text=[document.getHeaders({includeFooters:false}),document.getBody(),document.getTextboxes(),document.getFooters()]
    .map(text=>text.trim()).filter(Boolean).join('\n');
  return {pages:[text]};
}

try{
  const result=await parse();
  if(result.pages?.join('\n').length>120000)parentPort.postMessage({error:'length'});
  else parentPort.postMessage(result);
}catch(error){
  parentPort.postMessage({error:error?.name==='PasswordException'?'password':'format'});
}
