'use strict';
const assert=require('node:assert/strict');
const HEAD=['Business','Logo','Detail banner','Mobile and desktop','Website check','Website','Follow-up','Directory status','Directory category','Plan / arrangement','Monthly rate or equivalent ($)','Billing status','Public badge','Review due (Pacific)','Listing ID','Current logo','Current banner'];
function plan({snapshot,grid,sheetId,homeId,homeLabel}){
  assert(snapshot.rows.length && grid.length>1 && Number.isInteger(sheetId) && Number.isInteger(homeId));
  assert.deepEqual(grid[0].slice(0,14),HEAD.slice(0,14),'Unexpected roster structure');
  assert(!homeLabel || homeLabel==='Last successful sync','Sync status cell is occupied');
  for(let c=14;c<HEAD.length;c++)assert(!grid[0][c]||grid[0][c]===HEAD[c],'Column already in use');
  const req=[], byId=new Map(), unbound=new Map(), seen=new Set(), sourceIds=new Set();
  const value=x=>({userEnteredValue:typeof x==='number'?{numberValue:x}:{stringValue:x}});
  function update(sheet,row,col,values){req.push({updateCells:{start:{sheetId:sheet,rowIndex:row,columnIndex:col},rows:[{values:values.map(value)}],fields:'userEnteredValue'}})}
  function block(row,col,values){if(values.some((v,i)=>v!==(grid[row]?.[col+i]??'')))update(sheetId,row,col,values)}
  block(0,14,HEAD.slice(14));
  let end=grid.length;
  while(end>1&&!grid[end-1].some(v=>v!==''&&v!=null))end--;
  for(let i=1;i<end;i++){
    const name=grid[i][0],key=grid[i][14];if(key){assert(!byId.has(key),'Duplicate listing ID');byId.set(key,i)}else if(name){assert(!unbound.has(name),'Duplicate unlinked name');unbound.set(name,i)}
  }
  const src=snapshot.rows;for(const r of src){assert(r.id&&r.name&&!sourceIds.has(r.id));sourceIds.add(r.id)}
  let added=0;
  for(const r of src){
    let row=byId.get(r.id);
    if(row===undefined && unbound.has(r.name)){assert(src.filter(x=>x.name===r.name).length===1,'Ambiguous legacy row');row=unbound.get(r.name);unbound.delete(r.name)}
    if(row===undefined){row=end+added++;req.push({copyPaste:{source:{sheetId,startRowIndex:1,endRowIndex:2,startColumnIndex:0,endColumnIndex:17},destination:{sheetId,startRowIndex:row,endRowIndex:row+1,startColumnIndex:0,endColumnIndex:17},pasteType:'PASTE_FORMAT'}})}
    assert(!seen.has(row));seen.add(row);
    block(row,0,[r.name]);block(row,5,[r.url]);block(row,7,[r.status,r.category,r.plan,r.rate,r.billing,r.badge,r.due,r.id,r.logo,r.banner]);
  }
  for(const [key,row] of byId){if(!sourceIds.has(key)){
    assert(grid[row][9]==='Complimentary','Previously tracked paid subscription missing; no update');
    block(row,7,['Offline / review']);block(row,12,['Offline','',key,'Offline','Offline']);
  }}
  assert(!unbound.size,'Unmatched existing roster rows need review');
  update(homeId,19,0,['Last successful sync',snapshot.checked]);
  return req;
}
module.exports={plan};
