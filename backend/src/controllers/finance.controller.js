const R=require('../utils/response.util');
const FinanceService=require('../services/finance.service');
const InvoiceService=require('../services/invoice.service');
async function index(req,res,next){try{const r=await FinanceService.listQueue(req.user,req.query);return R.paginated(res,r.data,r.meta,'Finance queue loaded');}catch(e){return next(e);}}
async function history(req,res,next){try{const r=await FinanceService.listHistory(req.user,req.query);return R.paginated(res,r.data,r.meta,'Finance history loaded');}catch(e){return next(e);}}
async function show(req,res,next){try{return R.ok(res,await FinanceService.show(req.user,req.params.requestId),'Finance request loaded');}catch(e){return next(e);}}
async function review(req,res,next){try{return R.ok(res,await FinanceService.review(req.user,req.params.requestId,req.body),'Finance review saved');}catch(e){return next(e);}}
async function rejectRequest(req,res,next){try{return R.ok(res,await FinanceService.rejectRequest(req.user,req.params.requestId,req.body),'PB rejected by Finance');}catch(e){return next(e);}}
async function invoiceEligible(req,res,next){try{const r=await InvoiceService.listEligible(req.user,req.query);return R.paginated(res,r.data,r.meta,'Invoice-eligible PB loaded');}catch(e){return next(e);}}
async function invoiceGroups(req,res,next){try{const r=await InvoiceService.listGroups(req.user,req.query);return R.paginated(res,r.data,r.meta,'Invoice groups loaded');}catch(e){return next(e);}}
async function invoiceGroupShow(req,res,next){try{return R.ok(res,await InvoiceService.getGroup(req.user,req.params.id),'Invoice group loaded');}catch(e){return next(e);}}
async function invoiceGroupCreate(req,res,next){try{return R.created(res,await InvoiceService.createGroup(req.user,req.body),'Invoice group created');}catch(e){return next(e);}}
async function invoiceGroupAddRequests(req,res,next){try{return R.ok(res,await InvoiceService.addRequests(req.user,req.params.id,req.body),'PB added to invoice group');}catch(e){return next(e);}}
async function invoiceGroupRemoveRequest(req,res,next){try{return R.ok(res,await InvoiceService.removeRequest(req.user,req.params.id,req.params.requestId,req.body),'PB removed from invoice group');}catch(e){return next(e);}}

function extractMultipartFile(req){
  const contentType=String(req.headers['content-type']||'');
  if(!Buffer.isBuffer(req.body))return null;
  if(!contentType.toLowerCase().startsWith('multipart/form-data'))return req.body;
  const boundaryMatch=contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);const boundary=(boundaryMatch?.[1]||boundaryMatch?.[2]||'').trim();if(!boundary)return null;
  const marker=Buffer.from(`--${boundary}`);let cursor=0;
  while(true){
    const start=req.body.indexOf(marker,cursor);if(start<0)break;
    const next=req.body.indexOf(marker,start+marker.length);if(next<0)break;
    let part=req.body.slice(start+marker.length,next);
    if(part.slice(0,2).toString()==='\r\n')part=part.slice(2);
    if(part.slice(-2).toString()==='\r\n')part=part.slice(0,-2);
    const headerEnd=part.indexOf(Buffer.from('\r\n\r\n'));if(headerEnd<0){cursor=next;continue;}
    const headers=part.slice(0,headerEnd).toString('utf8');
    if(/content-disposition:[^\r\n]*(?:name="file"|filename=)/i.test(headers))return part.slice(headerEnd+4);
    cursor=next;
  }
  return null;
}
async function invoiceGroupsExport(req,res,next){try{const r=await InvoiceService.exportGroups(req.user,req.query);res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition',`attachment; filename="${r.filename}"`);res.setHeader('X-Report-Row-Count',String(r.row_count));return res.status(200).send(r.buffer);}catch(e){return next(e);}}
async function invoiceGroupsImportTemplate(req,res,next){try{const r=await InvoiceService.importTemplate(req.user);res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition',`attachment; filename="${r.filename}"`);return res.status(200).send(r.buffer);}catch(e){return next(e);}}
async function invoiceGroupsImport(req,res,next){try{const file=extractMultipartFile(req);return R.ok(res,await InvoiceService.importGroups(req.user,file),'Invoice grouping import completed');}catch(e){return next(e);}}
async function exportRequests(req,res,next){try{const r=await FinanceService.exportRequests(req.user,req.query);res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition',`attachment; filename="${r.filename}"`);res.setHeader('X-Report-Row-Count',String(r.row_count));return res.status(200).send(r.buffer);}catch(e){return next(e);}}
module.exports={index,history,show,review,rejectRequest,invoiceEligible,invoiceGroups,invoiceGroupShow,invoiceGroupCreate,invoiceGroupAddRequests,invoiceGroupRemoveRequest,invoiceGroupsExport,invoiceGroupsImportTemplate,invoiceGroupsImport,exportRequests};
