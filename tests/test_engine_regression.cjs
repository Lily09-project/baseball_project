const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
async function engine(file,model){
  const c={fetch:async()=>({json:async()=>JSON.parse(fs.readFileSync(model,'utf8'))})};
  vm.createContext(c);vm.runInContext(fs.readFileSync(file,'utf8')+'\nthis.engine=Engine;',c);
  await c.engine.load();return c.engine;
}
test('same exported parameters preserve original calculation formulas across 18 scenarios',async()=>{
  // Compare numeric formulas on the same v5 parameters and known-handed queries,
  // while independently checking Python/export parity in verify_decisions.py.
  const model=path.join(process.env.BASEBALL_STATIC_OUT||path.join(root,'docs/data'),'model.json');
  const before=await engine(path.join(root,'output/qa/baseline/engine.js'),model);
  const after=await engine(path.join(root,'docs/engine.js'),model);
  const teams=after.model().teams, fixtures=[];
  for(let i=0;i<teams.length;i++){
    const bat=teams[i],fld=teams[(i+1)%teams.length],my=after.model().rosters[bat],opp=after.model().rosters[fld];
    for(const inning of [1,7,9]) {
      fixtures.push({inning,half:'home',outs:1,bases:3,bat_score:2,fld_score:3,pitcher:opp.pitchers[0].name,
        due:my.hitters[0].name,due_pos:'DH',bench:my.hitters.slice(1,5).map(h=>h.name),bat_team:bat,fld_team:fld,
        next_batters:my.hitters.slice(0,3).map(h=>h.name),pen:opp.pitchers.slice(1,4).map(p=>p.name),pitch_count:90,starter:true});
    }
  }
  const results=[];
  // Percentile half-score rounding is intentionally aligned to Python in v3.
  const metrics=['價值分數','預估勝率','相對現任','誤差','每打席得分值','階層式','機器學習','預估失分','守方勝率增減','疲勞調整'];
  for(const body of fixtures){
    const a=after.evaluate(body),original=before.evaluate(body);
    for(const key of ['candidates','bullpen']){
      const rows=key==='candidates'?a[key]:a[key].rows,old=key==='candidates'?original[key]:original[key].rows;
      assert.equal(rows.length,old.length);
      rows.forEach((row,i)=>{
        assert.equal(row[key==='candidates'?'球員':'投手'],old[i][key==='candidates'?'球員':'投手']);
        for(const metric of metrics)if(metric!=='價值分數'&&typeof old[i][metric]==='number')
          assert.ok(Math.abs(row[metric]-old[i][metric])<=1e-10,metric+' '+row[metric]+' '+old[i][metric]);
      });
    }
    results.push(a);
  }
  // 追蹤中的情境檔只在明確要求時才重新產生；平時改為檢查它仍與目前模型一致，
  // 避免測試改寫追蹤檔，或與同時讀取它的 test_app_state 互相干擾。
  const fixturePath=path.join(root,'tests/fixtures/qa_scenarios.json'),generated=JSON.stringify(fixtures,null,2);
  if(process.env.BASEBALL_WRITE_FIXTURES==='1'){
    fs.mkdirSync(path.dirname(fixturePath),{recursive:true});
    fs.writeFileSync(fixturePath,generated);
  } else {
    const saved=fs.readFileSync(fixturePath,'utf8').split(String.fromCharCode(13)).join('');
    assert.equal(saved,generated,'tests/fixtures/qa_scenarios.json 與目前模型的名單不同；確認後以 BASEBALL_WRITE_FIXTURES=1 重新產生');
  }
  const reportDir=process.env.BASEBALL_REPORT_OUT||path.join(root,'output/qa');
  fs.mkdirSync(reportDir,{recursive:true});
  fs.writeFileSync(path.join(reportDir,'engine_regression.json'),JSON.stringify({scenarios:fixtures.length,same_parameter_formula_match:true,training_version:after.model().training_version,results},null,2));
});

test('starter accepts only boolean or omitted/null and preserves explicit reliever semantics',async()=>{
 const e=await engine(path.join(root,'docs/engine.js'),path.join(root,'docs/data/model.json'));
 const teams=e.model().teams,bat=teams[0],fld=teams[1],mine=e.model().rosters[bat],opp=e.model().rosters[fld];
 const body={inning:7,half:'home',outs:1,bases:0,bat_score:1,fld_score:1,pitcher:opp.pitchers[0].name,due:mine.hitters[0].name,due_pos:'DH',bench:[],bat_team:bat,fld_team:fld,next_batters:mine.hitters.slice(0,3).map(p=>p.name),pen:[],pitch_count:110};
 assert.throws(()=>e.evaluate({...body,date:'2025-04-01'}),/歷史情境請用回放/);
 assert.equal(e.evaluate({...body,date:e.model().cutoff}).situation.date,e.model().cutoff);
 for(const starter of ['false','true',0,1,[],{},[false]])assert.throws(()=>e.evaluate({...body,starter}),/starter/);
 for(const starter of [true,false])assert.equal(e.evaluate({...body,starter}).situation.starter,starter);
 for(const starter of [null,undefined])assert.equal(typeof e.evaluate({...body,starter}).situation.starter,'boolean');
 const reliever=e.evaluate({...body,starter:false});assert.equal(reliever.bullpen.rows[0].疲勞調整,0);
});
test('fatigue sensitivity holds the pool and leverage fixed and can change the recommended pitcher',async()=>{
 const e=await engine(path.join(root,'docs/engine.js'),path.join(root,'docs/data/model.json'));
 const rows=[
   {角色:'場上',投手:'Current',預估失分:.5,疲勞調整:.2,守方勝率增減:0},
   {角色:'牛棚',投手:'First',預估失分:.35,疲勞調整:0,守方勝率增減:1.5},
   {角色:'牛棚',投手:'Second',預估失分:.45,疲勞調整:.3,守方勝率增減:.5},
 ];
 const report=e.bullpenFatigueSensitivity(rows,10,1);
 assert.equal(report.current,'Current');
 assert.equal(report.withFatigue.replacement,'First');
 assert.equal(report.withoutFatigue.replacement,'Second');
 assert.ok(Math.abs(report.withoutFatigue.delta-1.5)<1e-12);
 assert.equal(report.changesRecommendation,true);
 assert.equal(e.bullpenFatigueSensitivity(rows.slice(0,2),10,1).withoutFatigue.replacement,null);
 assert.equal(e.bullpenFatigueSensitivity(rows,0,1).withoutFatigue.delta,0);
 assert.equal(e.bullpenFatigueSensitivity(rows,10,1.5).withFatigue.replacement,'First');
 assert.equal(e.bullpenFatigueSensitivity(rows.map(row=>({...row,疲勞調整:0})),10,1),null);
 assert.equal(e.bullpenFatigueSensitivity([{...rows[0],疲勞調整:null},...rows.slice(1)],10,1),null);
 assert.equal(e.bullpenFatigueSensitivity(rows.slice(0,1),10,1),null);
});
test('situations outside the valid range are rejected, never silently scored with league averages',async()=>{
 const e=await engine(path.join(root,'docs/engine.js'),path.join(root,'docs/data/model.json'));
 const teams=e.model().teams,bat=teams[0],fld=teams[1],mine=e.model().rosters[bat],opp=e.model().rosters[fld];
 const body={inning:7,half:'home',outs:1,bases:0,bat_score:1,fld_score:1,pitcher:opp.pitchers[0].name,due:mine.hitters[0].name,due_pos:'DH',bench:[],bat_team:bat,fld_team:fld,next_batters:mine.hitters.slice(0,3).map(p=>p.name),pen:[],pitch_count:40};
 assert.ok(e.evaluate(body));
 assert.ok(e.evaluate({...body,inning:'7',pitch_count:'40'}),'numeric strings from form fields still work');
 const bad=[{next_batters:[]},{next_batters:null},{next_batters:[body.due]},
   {next_batters:body.next_batters.slice(0,2)},{next_batters:mine.hitters.slice(0,4).map(p=>p.name)},
   {due_pos:"X"},{recent_weight:-1},{recent_weight:1.1},{fatigue_d2:0.51},{fatigue_d3:NaN},
   {lineup_positions:{[body.due]:"X"}},{streaks:[]},{half:'HOME'},{half:'xx'},{inning:0},{inning:13},{inning:7.5},{inning:'abc'},{outs:3},{outs:-1},{bases:8},{bases:1.5},
   {bat_score:-1},{bat_score:100},{fld_score:1.5},{pitch_count:'abc'},{pitch_count:12.5},{pitch_count:161},{pitch_count:-1},{streaks:{[opp.pitchers[0].name]:1.5}},{streaks:{[opp.pitchers[0].name]:11}}];
 for(const change of bad)assert.throws(()=>e.evaluate({...body,...change}),/須|無效|介於/,JSON.stringify(change));
 assert.throws(()=>e.detail('constructor',opp.pitchers[0].name),/無法辨識/);
 assert.throws(()=>e.detail(mine.hitters[0].name,'nobody'),/無法辨識/);
 assert.ok(e.detail(mine.hitters[0].name,opp.pitchers[0].name).cells.length>0);
});

test('bench preview matches the published fielding decision for every team',async()=>{
 const e=await engine(path.join(root,'docs/engine.js'),path.join(root,'docs/data/model.json'));
 const fixtures=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/qa_scenarios.json'),'utf8'));
 const seen=new Set();
 for(const body of fixtures.filter(row=>row.inning===7)){
   const roster=e.model().rosters[body.bat_team].hitters;
   for(const bench of [body.bench,roster.filter(row=>row.name!==body.due).map(row=>row.name)]){
     const players=bench.map(id=>roster.find(row=>row.name===id));
     for(const due_pos of ['DH','C','SS']){
       const rows=e.evaluate({...body,bench,due_pos}).candidates;
       const preview=e.previewBenchFielding(due_pos,players,id=>e.model().players[id]);
       for(const item of preview){
         const official=rows.find(row=>row.球員===item.name);
         assert.equal(item.status,official.守備);
         assert.equal(item.reason,official.守備說明);
         seen.add(item.status);
       }
     }
   }
 }
 assert.deepEqual([...seen].sort(),['ok','unknown','warn']);
});
