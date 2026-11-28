/** Validate actual enabled API stdout after native MySQL restarts; never print raw logs. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const text=await readFile(process.argv[2]??'.local/dev.log','utf8');
const records=[];
for(const line of text.split(/\r?\n/)){
 if(!line.includes('"diagnostic":"otthonra-startup-v1"'))continue;
 const at=line.indexOf('{');if(at<0)continue;
 let value;try{value=JSON.parse(line.slice(at));}catch{continue;}
 if(value.diagnostic==='otthonra-startup-v1')records.push(value);
}
assert.ok(records.length>0,'The actual API must emit opt-in startup measurements.');
const started=records.filter(row=>row.phase==='host.started'&&row.event==='mark');
assert.ok(started.length>0,'At least one instrumented real API must reach ApplicationStarted.');
const required=['database.initialize','database.schema-upgrade','database.streets','catalog.streets.load','catalog.streets.parse','catalog.streets.index','catalog.streets.sort'];
const complete=started.filter(start=>required.every(phase=>records.some(row=>row.runId===start.runId&&row.phase===phase&&row.event==='end')));
assert.ok(complete.length>0,'The same ready process must expose completed initializer and catalogue subphase timings.');
for(const row of records){
 assert.match(row.runId,/^[a-f0-9]{32}$/);
 assert.ok(Number.isFinite(row.elapsedMs)&&row.elapsedMs>=0);
 assert.ok(Number.isFinite(row.managedMemoryBytes)&&row.managedMemoryBytes>=0);
 if(row.durationMs!==null)assert.ok(Number.isFinite(row.durationMs)&&row.durationMs>=0);
 assert.ok(['start','end','failed','mark'].includes(row.event));
}
console.log(`Actual startup diagnostics passed: ${started.length} ready API processes; ${complete.length} complete initializer/catalogue phase sets; ${records.length} structured records.`);
