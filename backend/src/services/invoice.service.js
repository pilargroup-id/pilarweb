const { requireDatabase } = require('../config/database.config');
const AccessService = require('./access.service');
const ActivityService = require('./activity.service');
const UserUtil = require('../utils/user.util');
const SchemaUtil = require('../utils/schema.util');
const { createError, optionalText, parsePositiveInt, normalizeDate } = require('../utils/business.util');
const { createWorkbookBuffer, parseWorkbookRows } = require('../utils/xlsx.util');

const COMPANY_NAMES = Object.freeze({
  KPI: 'PT Kato Piagam Indonesia',
  PNM: 'PT Pilar Niaga Makmur',
});

function normalizeCompanyCode(value,{required=false}={}){
  const raw=String(value||'').trim().toUpperCase();
  if(!raw){if(required)throw createError('company_code is required',422,'INVOICE_COMPANY_REQUIRED');return null;}
  const code=raw==='KATO'?'KPI':raw;
  if(!COMPANY_NAMES[code])throw createError('company_code must be KPI or PNM',422,'INVOICE_COMPANY_INVALID');
  return code;
}

function dt(value){
  if(!value)return'';
  if(value instanceof Date)return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(value);
  return String(value).replace('T',' ').slice(0,19);
}

function filenameStamp(){
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
    .format(new Date()).replace(/[-: ]/g,'');
}

function companyFilter(column,code,params){
  if(code==='KPI')return `${column} IN ('KPI','KATO')`;
  if(code){params.push(code);return `${column}=?`;}
  return null;
}

function uniqueRequestIds(value){
  if(!Array.isArray(value)||!value.length)throw createError('request_ids must contain at least one PB',422,'INVOICE_REQUESTS_REQUIRED');
  const ids=[...new Set(value.map(v=>String(v||'').trim()).filter(Boolean))];
  if(!ids.length)throw createError('request_ids must contain at least one PB',422,'INVOICE_REQUESTS_REQUIRED');
  return ids;
}

async function listEligible(user,query={}){
  await AccessService.requireModuleAccess(user,'FINANCE');
  const db=requireDatabase();const page=parsePositiveInt(query.page,1,100000);const limit=parsePositiveInt(query.limit,20,100);const offset=(page-1)*limit;const params=[];
  // status=GROUPED lists PB that are actively assigned to an invoice group (with the invoice number);
  // default (READY) lists PB still waiting to be grouped.
  const grouped=String(query.status||'').trim().toUpperCase()==='GROUPED';
  // PB without an item company snapshot (created before migration 013) is still eligible;
  // its company is set when it is assigned to an invoice group.
  let from='FROM requests r';
  let where="WHERE r.request_origin='NORMAL' AND r.status='COMPLETED'";
  if(grouped){
    from+=' INNER JOIN finance_invoice_group_requests figr ON figr.request_id=r.id AND figr.removed_at IS NULL INNER JOIN finance_invoice_groups fig ON fig.id=figr.invoice_group_id';
  }else{
    where+=" AND r.invoice_status='READY_TO_INVOICE'";
  }
  const companyCode=normalizeCompanyCode(query.company_code);
  const companyCondition=companyFilter('r.item_company_code',companyCode,params);
  if(companyCondition)where+=` AND ${companyCondition}`;
  if(query.search){
    const s=`%${String(query.search).trim()}%`;
    where+=' AND (r.request_number LIKE ? OR r.requester_name LIKE ? OR r.request_purpose_name LIKE ? OR r.target_department_name LIKE ?';params.push(s,s,s,s);
    if(grouped){where+=' OR fig.invoice_number LIKE ?';params.push(s);}
    where+=')';
  }
  const groupCols=grouped?',fig.id AS invoice_group_id,fig.invoice_number,figr.assigned_at,figr.assigned_by_name':'';
  const order=grouped?'ORDER BY figr.assigned_at DESC,fig.invoice_number ASC,r.request_number ASC':'ORDER BY r.completed_at ASC,r.request_number ASC';
  const[count]=await db.query(`SELECT COUNT(*) AS total ${from} ${where}`,params);
  const[rows]=await db.query(`SELECT r.id AS request_id,r.request_number,r.item_company_code,r.item_company_name,r.invoice_status,r.requester_name,r.department_name,r.target_department_name,r.request_purpose_name,r.completed_at${groupCols} ${from} ${where} ${order} LIMIT ? OFFSET ?`,[...params,limit,offset]);
  const total=Number(count[0]?.total||0);return{data:rows,meta:{page,limit,total,totalPages:Math.max(1,Math.ceil(total/limit))}};
}

async function listGroups(user,query={}){
  await AccessService.requireModuleAccess(user,'FINANCE');
  const db=requireDatabase();const page=parsePositiveInt(query.page,1,100000);const limit=parsePositiveInt(query.limit,20,100);const offset=(page-1)*limit;const params=[];let where='WHERE 1=1';
  const companyCode=normalizeCompanyCode(query.company_code);
  const companyCondition=companyFilter('fig.item_company_code',companyCode,params);
  if(companyCondition)where+=` AND ${companyCondition}`;
  if(query.search){const s=`%${String(query.search).trim()}%`;where+=' AND fig.invoice_number LIKE ?';params.push(s);}
  const[count]=await db.query(`SELECT COUNT(*) AS total FROM finance_invoice_groups fig ${where}`,params);
  const[rows]=await db.query(`SELECT fig.*,(SELECT COUNT(*) FROM finance_invoice_group_requests figr WHERE figr.invoice_group_id=fig.id AND figr.removed_at IS NULL) AS active_request_count FROM finance_invoice_groups fig ${where} ORDER BY fig.created_at DESC,fig.id DESC LIMIT ? OFFSET ?`,[...params,limit,offset]);
  const total=Number(count[0]?.total||0);return{data:rows,meta:{page,limit,total,totalPages:Math.max(1,Math.ceil(total/limit))}};
}

async function getGroup(user,id){
  await AccessService.requireModuleAccess(user,'FINANCE');const db=requireDatabase();const[groups]=await db.query('SELECT * FROM finance_invoice_groups WHERE id=? LIMIT 1',[Number(id)]);const group=groups[0];if(!group)throw createError('Invoice group not found',404,'INVOICE_GROUP_NOT_FOUND');
  const[active]=await db.query(`SELECT figr.id AS membership_id,figr.assigned_at,figr.assigned_by_user_id,figr.assigned_by_name,r.id AS request_id,r.request_number,r.item_company_code,r.item_company_name,r.invoice_status,r.requester_name,r.department_name,r.target_department_name,r.request_purpose_name,r.completed_at FROM finance_invoice_group_requests figr INNER JOIN requests r ON r.id=figr.request_id WHERE figr.invoice_group_id=? AND figr.removed_at IS NULL ORDER BY figr.assigned_at,figr.id`,[group.id]);
  const[removed]=await db.query(`SELECT figr.id AS membership_id,figr.assigned_at,figr.assigned_by_name,figr.removed_at,figr.removed_by_user_id,figr.removed_by_name,figr.removal_reason,r.id AS request_id,r.request_number FROM finance_invoice_group_requests figr INNER JOIN requests r ON r.id=figr.request_id WHERE figr.invoice_group_id=? AND figr.removed_at IS NOT NULL ORDER BY figr.removed_at DESC,figr.id DESC`,[group.id]);
  return{...group,requests:active,removed_requests:removed};
}

async function lockEligibleRequests(c,ids){
  const placeholders=ids.map(()=>'?').join(',');
  const[rows]=await c.query(`SELECT * FROM requests WHERE id IN (${placeholders}) ORDER BY id FOR UPDATE`,ids);
  if(rows.length!==ids.length){const found=new Set(rows.map(r=>String(r.id)));const missing=ids.filter(id=>!found.has(String(id)));throw createError(`PB not found: ${missing.join(', ')}`,404,'INVOICE_REQUEST_NOT_FOUND');}
  for(const r of rows){
    if(r.request_origin!=='NORMAL'||r.status!=='COMPLETED'||r.invoice_status!=='READY_TO_INVOICE')throw createError(`PB ${r.request_number} is not ready to invoice`,409,'PB_NOT_READY_TO_INVOICE');
    const[active]=await c.query('SELECT id,invoice_group_id FROM finance_invoice_group_requests WHERE request_id=? AND removed_at IS NULL LIMIT 1 FOR UPDATE',[r.id]);
    if(active[0])throw createError(`PB ${r.request_number} is already assigned to an invoice`,409,'PB_ALREADY_INVOICED');
  }
  return rows;
}

async function assignRows(c,group,rows,actor){
  for(const r of rows){
    if(!r.item_company_code){
      // Legacy PB without company snapshot: take the invoice group's company.
      await c.query('UPDATE requests SET item_company_code=?,item_company_name=? WHERE id=?',[group.item_company_code,group.item_company_name,r.id]);
    }else{
      const requestCompany=normalizeCompanyCode(r.item_company_code,{required:true});
      const groupCompany=normalizeCompanyCode(group.item_company_code,{required:true});
      if(requestCompany!==groupCompany)throw createError(`PB ${r.request_number} belongs to ${r.item_company_name}; invoice group belongs to ${group.item_company_name}`,409,'INVOICE_COMPANY_MISMATCH');
      if(r.item_company_code!==requestCompany)await c.query('UPDATE requests SET item_company_code=?,item_company_name=? WHERE id=?',[requestCompany,COMPANY_NAMES[requestCompany],r.id]);
    }
    const[result]=await c.query(`INSERT INTO finance_invoice_group_requests (invoice_group_id,request_id,assigned_by_user_id,assigned_by_name,assigned_at) VALUES (?,?,?,?,NOW())`,[group.id,r.id,actor.user_id,actor.name]);
    await c.query("UPDATE requests SET invoice_status='INVOICED' WHERE id=?",[r.id]);
    await ActivityService.log(c,{request_id:r.id,entity_type:'FINANCE_INVOICE_GROUP',entity_id:group.id,action_code:'PB_ASSIGNED_TO_INVOICE',actor_user_id:actor.user_id,actor_name:actor.name,after:{membership_id:result.insertId,invoice_number:group.invoice_number,item_company_code:group.item_company_code}});
  }
}

async function createGroup(user,payload={}){
  const invoiceNumber=String(payload.invoice_number||'').trim();if(!invoiceNumber)throw createError('invoice_number is required',422,'INVOICE_NUMBER_REQUIRED');if(invoiceNumber.length>120)throw createError('invoice_number is too long',422,'VALIDATION_ERROR');const ids=uniqueRequestIds(payload.request_ids);const note=optionalText(payload.note,5000);
  const db=requireDatabase();const c=await db.getConnection();try{await c.beginTransaction();await AccessService.requireModuleAccess(user,'FINANCE',c);const[duplicate]=await c.query('SELECT id FROM finance_invoice_groups WHERE invoice_number=? LIMIT 1 FOR UPDATE',[invoiceNumber]);if(duplicate[0])throw createError('invoice_number already exists',409,'INVOICE_NUMBER_DUPLICATE');const rows=await lockEligibleRequests(c,ids);
    // Invoice company: from the PB snapshots when present, otherwise chosen by Finance (company_code).
    const snapshotCodes=[...new Set(rows.map(r=>r.item_company_code?normalizeCompanyCode(r.item_company_code,{required:true}):null).filter(Boolean))];
    if(snapshotCodes.length>1)throw createError('All PBs in one invoice must belong to the same company',409,'INVOICE_COMPANY_MISMATCH');
    const requestedCode=normalizeCompanyCode(payload.company_code);
    if(requestedCode&&snapshotCodes[0]&&requestedCode!==snapshotCodes[0])throw createError(`Selected company does not match PB company (${snapshotCodes[0]})`,409,'INVOICE_COMPANY_MISMATCH');
    const companyCode=snapshotCodes[0]||requestedCode;
    if(!companyCode)throw createError('company_code is required because the selected PBs have no company',422,'INVOICE_COMPANY_REQUIRED');
    const companyName=COMPANY_NAMES[companyCode];
    const actor=UserUtil.snapshot(user);const[result]=await c.query(`INSERT INTO finance_invoice_groups (invoice_number,item_company_code,item_company_name,note,created_by_user_id,created_by_name) VALUES (?,?,?,?,?,?)`,[invoiceNumber,companyCode,companyName,note,actor.user_id,actor.name]);const group={id:result.insertId,invoice_number:invoiceNumber,item_company_code:companyCode,item_company_name:companyName};await assignRows(c,group,rows,actor);await c.commit();return getGroup(user,group.id);}catch(e){await c.rollback();if(e?.code==='ER_DUP_ENTRY')throw createError('invoice_number already exists',409,'INVOICE_NUMBER_DUPLICATE');throw e;}finally{c.release();}
}

async function addRequests(user,id,payload={}){
  const ids=uniqueRequestIds(payload.request_ids);const db=requireDatabase();const c=await db.getConnection();try{await c.beginTransaction();await AccessService.requireModuleAccess(user,'FINANCE',c);const[groups]=await c.query('SELECT * FROM finance_invoice_groups WHERE id=? LIMIT 1 FOR UPDATE',[Number(id)]);const group=groups[0];if(!group)throw createError('Invoice group not found',404,'INVOICE_GROUP_NOT_FOUND');const rows=await lockEligibleRequests(c,ids);const actor=UserUtil.snapshot(user);await assignRows(c,group,rows,actor);await c.commit();return getGroup(user,group.id);}catch(e){await c.rollback();throw e;}finally{c.release();}
}

async function removeRequest(user,id,requestId,payload={}){
  const reason=optionalText(payload.reason,5000);if(!reason)throw createError('reason is required to remove a PB from an invoice',422,'INVOICE_REMOVE_REASON_REQUIRED');const db=requireDatabase();const c=await db.getConnection();try{await c.beginTransaction();await AccessService.requireModuleAccess(user,'FINANCE',c);const[groups]=await c.query('SELECT * FROM finance_invoice_groups WHERE id=? LIMIT 1 FOR UPDATE',[Number(id)]);const group=groups[0];if(!group)throw createError('Invoice group not found',404,'INVOICE_GROUP_NOT_FOUND');const[requests]=await c.query('SELECT * FROM requests WHERE id=? LIMIT 1 FOR UPDATE',[String(requestId)]);const r=requests[0];if(!r)throw createError('PB not found',404,'REQUEST_NOT_FOUND');const[memberships]=await c.query('SELECT * FROM finance_invoice_group_requests WHERE invoice_group_id=? AND request_id=? AND removed_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE',[group.id,r.id]);const membership=memberships[0];if(!membership)throw createError('PB is not actively assigned to this invoice',409,'PB_NOT_IN_INVOICE_GROUP');const actor=UserUtil.snapshot(user);await c.query(`UPDATE finance_invoice_group_requests SET removed_at=NOW(),removed_by_user_id=?,removed_by_name=?,removal_reason=? WHERE id=?`,[actor.user_id,actor.name,reason,membership.id]);await c.query("UPDATE requests SET invoice_status='READY_TO_INVOICE' WHERE id=?",[r.id]);await ActivityService.log(c,{request_id:r.id,entity_type:'FINANCE_INVOICE_GROUP',entity_id:group.id,action_code:'PB_REMOVED_FROM_INVOICE',actor_user_id:actor.user_id,actor_name:actor.name,before:{invoice_number:group.invoice_number,invoice_status:r.invoice_status},after:{invoice_status:'READY_TO_INVOICE',reason}});await c.commit();return getGroup(user,group.id);}catch(e){await c.rollback();throw e;}finally{c.release();}
}


function normalizeImportRows(parsed){
  const headers=new Set(parsed.headers||[]);
  if(!headers.has('invoice_number')||!headers.has('request_number'))throw createError('Excel must contain Invoice Number and PB Number columns',422,'INVOICE_IMPORT_COLUMNS_REQUIRED');
  const rows=parsed.rows||[];
  if(!rows.length)throw createError('Excel import has no data rows',422,'INVOICE_IMPORT_EMPTY');
  if(rows.length>5000)throw createError('Excel import is limited to 5000 rows',422,'INVOICE_IMPORT_TOO_LARGE');
  const groups=new Map();const pbToInvoice=new Map();
  for(const row of rows){
    const invoiceNumber=String(row.invoice_number||'').trim();
    const requestNumber=String(row.request_number||'').trim().toUpperCase();
    const note=optionalText(row.note,5000);
    if(!invoiceNumber||!requestNumber)throw createError(`Row ${row.__row_number}: Invoice Number and PB Number are required`,422,'INVOICE_IMPORT_ROW_INVALID');
    if(invoiceNumber.length>120)throw createError(`Row ${row.__row_number}: Invoice Number is too long`,422,'INVOICE_IMPORT_ROW_INVALID');
    const existingInvoice=pbToInvoice.get(requestNumber);
    if(existingInvoice&&existingInvoice!==invoiceNumber)throw createError(`PB ${requestNumber} appears under more than one invoice`,422,'INVOICE_IMPORT_PB_DUPLICATE');
    pbToInvoice.set(requestNumber,invoiceNumber);
    if(!groups.has(invoiceNumber))groups.set(invoiceNumber,{invoice_number:invoiceNumber,note:null,request_numbers:[]});
    const group=groups.get(invoiceNumber);
    if(note&&group.note&&note!==group.note)throw createError(`Invoice ${invoiceNumber} has conflicting notes in the Excel file`,422,'INVOICE_IMPORT_NOTE_CONFLICT');
    if(note&&!group.note)group.note=note;
    if(!group.request_numbers.includes(requestNumber))group.request_numbers.push(requestNumber);
  }
  return [...groups.values()];
}

async function importGroups(user,buffer){
  if(!Buffer.isBuffer(buffer)||!buffer.length)throw createError('Excel file is required',422,'INVOICE_IMPORT_FILE_REQUIRED');
  let parsed;try{parsed=parseWorkbookRows(buffer);}catch(e){throw createError(`Invalid Excel file: ${e.message}`,422,'INVOICE_IMPORT_INVALID_FILE');}
  const imports=normalizeImportRows(parsed);const db=requireDatabase();const c=await db.getConnection();const actor=UserUtil.snapshot(user);
  const summary={rows_processed:parsed.rows.length,invoice_groups_created:0,invoice_groups_existing:0,pb_assigned:0,pb_skipped_already_grouped:0,invoices:[]};
  try{
    await c.beginTransaction();await AccessService.requireModuleAccess(user,'FINANCE',c);
    for(const item of imports){
      const placeholders=item.request_numbers.map(()=>'?').join(',');
      const[requestRows]=await c.query(`SELECT * FROM requests WHERE request_number IN (${placeholders}) ORDER BY request_number FOR UPDATE`,item.request_numbers);
      const byNumber=new Map(requestRows.map(r=>[String(r.request_number).toUpperCase(),r]));
      const missing=item.request_numbers.filter(n=>!byNumber.has(n));
      if(missing.length)throw createError(`PB not found: ${missing.join(', ')}`,404,'INVOICE_IMPORT_PB_NOT_FOUND');
      const[existingGroups]=await c.query('SELECT * FROM finance_invoice_groups WHERE invoice_number=? LIMIT 1 FOR UPDATE',[item.invoice_number]);
      let group=existingGroups[0]||null;let companyCode=null;const assignable=[];let skipped=0;
      for(const requestNumber of item.request_numbers){
        const r=byNumber.get(requestNumber);
        if(r.request_origin!=='NORMAL'||r.status!=='COMPLETED')throw createError(`PB ${r.request_number} is not completed`,409,'PB_NOT_READY_TO_INVOICE');
        if(!r.item_company_code||!r.item_company_name)throw createError(`PB ${r.request_number} does not have item company snapshot`,409,'PB_ITEM_COMPANY_MISSING');
        const requestCompany=normalizeCompanyCode(r.item_company_code,{required:true});
        if(!companyCode)companyCode=requestCompany;
        if(companyCode!==requestCompany)throw createError(`Invoice ${item.invoice_number} contains PBs from different companies`,409,'INVOICE_COMPANY_MISMATCH');
        const[activeRows]=await c.query('SELECT id,invoice_group_id FROM finance_invoice_group_requests WHERE request_id=? AND removed_at IS NULL LIMIT 1 FOR UPDATE',[r.id]);
        const active=activeRows[0];
        if(active){
          if(group&&Number(active.invoice_group_id)===Number(group.id)){skipped+=1;continue;}
          throw createError(`PB ${r.request_number} is already assigned to another invoice`,409,'PB_ALREADY_INVOICED');
        }
        if(r.invoice_status!=='READY_TO_INVOICE')throw createError(`PB ${r.request_number} is not ready to invoice`,409,'PB_NOT_READY_TO_INVOICE');
        assignable.push(r);
      }
      if(group){
        if(String(group.status||'ACTIVE').toUpperCase()!=='ACTIVE')throw createError(`Invoice ${item.invoice_number} is not active`,409,'INVOICE_GROUP_NOT_ACTIVE');
        if(normalizeCompanyCode(group.item_company_code,{required:true})!==companyCode)throw createError(`Invoice ${item.invoice_number} belongs to another company`,409,'INVOICE_COMPANY_MISMATCH');
        summary.invoice_groups_existing+=1;
      }else{
        const[result]=await c.query(`INSERT INTO finance_invoice_groups (invoice_number,item_company_code,item_company_name,note,created_by_user_id,created_by_name) VALUES (?,?,?,?,?,?)`,[item.invoice_number,companyCode,COMPANY_NAMES[companyCode],item.note,actor.user_id,actor.name]);
        group={id:result.insertId,invoice_number:item.invoice_number,item_company_code:companyCode,item_company_name:COMPANY_NAMES[companyCode],note:item.note,status:'ACTIVE'};
        summary.invoice_groups_created+=1;
      }
      if(assignable.length)await assignRows(c,group,assignable,actor);
      summary.pb_assigned+=assignable.length;summary.pb_skipped_already_grouped+=skipped;
      summary.invoices.push({invoice_number:item.invoice_number,company_code:companyCode,assigned:assignable.length,skipped});
    }
    await c.commit();return summary;
  }catch(e){await c.rollback();if(e?.code==='ER_DUP_ENTRY')throw createError('Invoice number or PB membership already exists',409,'INVOICE_IMPORT_DUPLICATE');throw e;}finally{c.release();}
}

async function exportGroups(user,query={}){
  await AccessService.requireModuleAccess(user,'FINANCE');const db=requireDatabase();const params=[];const clauses=['1=1'];
  const companyCode=normalizeCompanyCode(query.company_code);const companyCondition=companyFilter('fig.item_company_code',companyCode,params);if(companyCondition)clauses.push(companyCondition);
  if(query.search){const term=`%${String(query.search).trim()}%`;clauses.push('(fig.invoice_number LIKE ? OR r.request_number LIKE ? OR r.requester_name LIKE ?)');params.push(term,term,term);}
  if(query.date_from){clauses.push('DATE(fig.created_at)>=?');params.push(normalizeDate(query.date_from,'date_from',true));}
  if(query.date_to){clauses.push('DATE(fig.created_at)<=?');params.push(normalizeDate(query.date_to,'date_to',true));}
  const includeRemoved=['1','true','yes'].includes(String(query.include_removed||'').toLowerCase());if(!includeRemoved)clauses.push('figr.removed_at IS NULL');
  const[rows]=await db.query(`SELECT fig.invoice_number,fig.item_company_code,fig.item_company_name,fig.note AS group_note,fig.created_at AS group_created_at,fig.created_by_name AS group_created_by,figr.assigned_at,figr.assigned_by_name,figr.removed_at,figr.removed_by_name,figr.removal_reason,r.request_number,r.status AS request_status,r.invoice_status,r.requester_name,r.department_name,r.target_department_name,r.request_purpose_name,r.completed_at FROM finance_invoice_groups fig INNER JOIN finance_invoice_group_requests figr ON figr.invoice_group_id=fig.id INNER JOIN requests r ON r.id=figr.request_id WHERE ${clauses.join(' AND ')} ORDER BY fig.created_at DESC,fig.invoice_number,r.request_number,figr.id`,params);
  const exportRows=rows.map(r=>({
    invoice_number:r.invoice_number,company_code:normalizeCompanyCode(r.item_company_code,{required:true}),company_name:COMPANY_NAMES[normalizeCompanyCode(r.item_company_code,{required:true})],pb_number:r.request_number,request_status:r.request_status,invoice_status:r.invoice_status,
    requester:r.requester_name,requester_department:r.department_name,target_department:r.target_department_name,purpose:r.request_purpose_name,completed_at:dt(r.completed_at),assigned_at:dt(r.assigned_at),assigned_by:r.assigned_by_name||'',membership_status:r.removed_at?'REMOVED':'ACTIVE',removed_at:dt(r.removed_at),removed_by:r.removed_by_name||'',removal_reason:r.removal_reason||'',group_note:r.group_note||'',group_created_at:dt(r.group_created_at),group_created_by:r.group_created_by||''
  }));
  const columns=[
    ['invoice_number','Invoice Number',24],['company_code','Company Code',14],['company_name','Company Name',28],['pb_number','PB Number',18],['request_status','Request Status',20],['invoice_status','Invoice Status',20],['requester','Requester',24],['requester_department','Requester Department',24],['target_department','Target Department',24],['purpose','Purpose',22],['completed_at','PB Completed At',20],['assigned_at','Grouped At',20],['assigned_by','Grouped By',24],['membership_status','Membership Status',18],['removed_at','Removed At',20],['removed_by','Removed By',24],['removal_reason','Removal Reason',36],['group_note','Invoice Note',36],['group_created_at','Invoice Created At',20],['group_created_by','Invoice Created By',24]
  ].map(([key,header,width])=>({key,header,width}));
  return{buffer:createWorkbookBuffer({sheetName:'Invoice Grouping',columns,rows:exportRows}),filename:`pilarweb-invoice-grouping-${filenameStamp()}.xlsx`,row_count:exportRows.length};
}

async function importTemplate(user){
  await AccessService.requireModuleAccess(user,'FINANCE');
  const columns=[{key:'invoice_number',header:'Invoice Number',width:28},{key:'request_number',header:'PB Number',width:20},{key:'note',header:'Note',width:40}];
  return{buffer:createWorkbookBuffer({sheetName:'Invoice Import',columns,rows:[]}),filename:'pilarweb-invoice-grouping-import-template.xlsx'};
}

// Invoice grouping needs migration 013 (requests.item_company_* / invoice_status and the
// finance_invoice_* tables). Until it is applied, every endpoint answers with a clear error
// instead of a raw SQL "Unknown column" failure.
function requireInvoiceSchema(fn){return async(...args)=>{if(!(await SchemaUtil.hasInvoiceSchema()))throw createError('Invoice grouping is not available yet: database migration 013 has not been applied',503,'INVOICE_GROUPING_UNAVAILABLE');return fn(...args);};}

module.exports={listEligible:requireInvoiceSchema(listEligible),listGroups:requireInvoiceSchema(listGroups),getGroup:requireInvoiceSchema(getGroup),createGroup:requireInvoiceSchema(createGroup),addRequests:requireInvoiceSchema(addRequests),removeRequest:requireInvoiceSchema(removeRequest),importGroups:requireInvoiceSchema(importGroups),exportGroups:requireInvoiceSchema(exportGroups),importTemplate:requireInvoiceSchema(importTemplate)};
