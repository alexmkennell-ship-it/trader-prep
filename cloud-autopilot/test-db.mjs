import {DatabaseSync} from 'node:sqlite';
export function database(){
 const sqlite=new DatabaseSync(':memory:');
 return {exec(sql,...args){
  const rows=sqlite.prepare(sql).all(...args);
  return {toArray:()=>rows,one:()=>{if(rows.length!==1)throw Error('Expected one row');return rows[0]},[Symbol.iterator]:()=>rows[Symbol.iterator]()};
 }};
}
