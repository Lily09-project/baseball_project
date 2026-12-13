"use strict";
/* 靜態版計算引擎（GitHub Pages 用）：與 src/model.py、src/engine.py、src/roster.py、src/fatigue.py 邏輯一致。
   模型參數來自 data/model.json（python src/export_static.py 匯出）。 */

const Engine = (() => {
  let M = null;
  const POS_ZH = { C: "捕手", "1B": "一壘", "2B": "二壘", "3B": "三壘", SS: "游擊", LF: "左外野", CF: "中外野", RF: "右外野", DH: "指定打擊" };

  let loading = null;
  async function load(base = "data/") {
    if (M) return M;
    // 同時多次載入共用同一個請求；失敗後下次呼叫可重試
    if (!loading) loading = (async () => {
      const response = await fetch(base + "model.json", {cache:"no-cache"});
      if (response.ok === false) throw new Error('模型資料載入失敗（HTTP ' + response.status + '），請重新載入頁面');
      const model = await response.json();
      if(model.training_version!==5||model.engine_contract!==5||!model.batch_id||model.identity_namespace!=='rebas:CPBL')throw new Error('模型資料版本不相容，請重新載入完整版本');
      M = model;
      return M;
    })().finally(() => { loading = null; });
    return loading;
  }

  // ---------- 局勢 ----------
  function stateKey(inning, half, diff, bases, outs) {
    const inn = Math.min(Math.max(inning, 1), 9);
    const innB = inn <= 3 ? "1-3" : inn <= 6 ? "4-6" : String(inn);
    return [innB, half, Math.max(-4, Math.min(4, Math.trunc(diff))), bases, outs];
  }
  function runToWin(inning, half, batScore, fldScore, bases, outs) {
    const k = stateKey(inning, half, batScore - fldScore, bases, outs);
    const values = [M.slope_fine[k.join("|")], M.slope_coarse[k.slice(0, 3).join("|")], M.slope_all];
    for (const value of values) {
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
    }
    throw new Error('局勢勝率換算缺少有效的非負校準，請重建模型');
  }

  // ---------- 對戰 ----------
  const hand = (h) => (h === 'L' || h === 'R' ? h : 'U');
  const playerName = id => M.players?.[id] || (String(id).startsWith('rebas:CPBL:')?'未有姓名紀錄的球員':id);
  function batHand(batter, phand) {
    const h = M.bhand[batter] || 'U';
    return h === 'S' ? (phand === 'R' ? 'L' : phand === 'L' ? 'R' : 'U') : h;
  }
  function pitchMix(pitcher, bhand, pitchHand) {
    bhand = hand(bhand);
    if(bhand==='U'){
      const pairs=['L','R'].map(h=>pitchMix(pitcher,h,pitchHand));
      return {m:M.cells.map((_,i)=>(pairs[0].m[i]+pairs[1].m[i])/2),n:Math.min(...pairs.map(x=>x.n))};
    }
    const row = M.mix[pitcher] && M.mix[pitcher][bhand];
    if (row) return { m: row.slice(0, M.cells.length), n: row[M.cells.length] };
    const ph = hand(pitchHand || (M.model_phand||M.phand)[pitcher]);
    if(ph==='U')return {m:M.cells.map((_,i)=>(M.league_mix[`L|${bhand}`][i]+M.league_mix[`R|${bhand}`][i])/2),n:0};
    return { m: M.league_mix[`${ph}|${bhand}`], n: 0 };
  }
  function neutralBase(m) {
    return M.cells.reduce((s, c, i) => s + m[i] * ((M.league[`同側|${c}`] || 0) + (M.league[`異側|${c}`] || 0)) / 2, 0);
  }
  function matchup(batter, bhand, pitcher, pitchHand) {
    bhand = hand(bhand);
    const ph = hand(pitchHand || (M.model_phand||M.phand)[pitcher]);
    if(bhand==='U'||ph==='U'){
      const variants=(bhand==='U'?['L','R']:[bhand]).flatMap(bh=>(ph==='U'?['L','R']:[ph]).map(p=>matchup(batter,bh,pitcher,p)));
      const avg=key=>variants.reduce((s,v)=>s+v[key],0)/variants.length;
      const out=Object.fromEntries(Object.keys(variants[0]).map(key=>[key,Array.isArray(variants[0][key])?variants[0][key].map((_,i)=>variants.reduce((s,v)=>s+v[key][i],0)/variants.length):avg(key)]));
      out.n=Math.min(...variants.map(v=>v.n));out.mix_n=Math.min(...variants.map(v=>v.mix_n));
      out.se_pa=Math.sqrt(variants.reduce((s,v)=>s+v.se_pa**2+(v.rel_pa-out.rel_pa)**2,0)/variants.length);
      return out;
    }
    const { m, n: mixN } = pitchMix(pitcher, bhand, ph);
    const platoonKey = ph === bhand ? "同側" : "異側";
    const lgBase = M.cells.reduce((s, c, i) => s + m[i] * (M.league[`${platoonKey}|${c}`] || 0), 0);
    const a = M.bat_all[batter];
    const [aEff, aVar, n] = a ? a : [0, M.k.sigma2 / M.k.bat, 0];
    const bc = M.bat_cell[batter] || {};
    const cellEff = M.cells.map((c) => (bc[c] ? bc[c][0] : 0));
    const cellVar = M.cells.map((c) => (bc[c] ? bc[c][1] : 0));
    const q = M.pit_all[pitcher] ? M.pit_all[pitcher][0] : 0;
    const fit = M.cells.reduce((s, _, i) => s + m[i] * cellEff[i], 0);
    const skill = aEff + fit;
    const platoon = lgBase - neutralBase(m);
    const se = Math.sqrt(aVar + M.cells.reduce((s, _, i) => s + m[i] ** 2 * cellVar[i], 0));
    const f = M.ppa;
    return {
      per_pa: (lgBase + skill + q) * f, rel_pa: (skill + platoon) * f, skill_pa: skill * f, fit_pa: fit * f,
      platoon_pa: platoon * f, se_pa: se * f, n: Math.trunc(n), mix_n: Math.trunc(mixN), mix: m, cell_eff: cellEff,
    };
  }

  // ---------- 梯度提升樹模擬（預先計算的打者 × 投手表）----------
  let hIdx = null;
  function mlAbs(batter, pitcher) {
    if (!M.ml) return null;
    if (!hIdx) hIdx = Object.fromEntries(M.ml.hitters.map((h, i) => [h, i]));
    const row = M.ml.grid[pitcher], i = hIdx[batter];
    return row && i != null ? row[i] : null;
  }
  function mlRel(batter, pitcher) {
    const v = mlAbs(batter, pitcher);
    return v == null ? null : v - M.ml.ref[pitcher];
  }

  // ---------- 守備 ----------
  const positionsOf = (name) => M.eligible[name] || [];
  const canPlay = (name, pos) => pos === "DH" || positionsOf(name).includes(pos);
  function defensePlan(outPos, inName, benchAfter, eligible=canPlay, label=playerName) {
    if (outPos === 'DH') return ['ok', `${label(inName)} 接任指定打擊`, 'direct'];
    let msg, status, replacement;
    if (eligible(inName, outPos)) {
      msg = `${label(inName)} 可直接接守${POS_ZH[outPos]}`; status = 'ok';
    } else {
      const cover = benchAfter.filter((b) => eligible(b, outPos));
      if (!cover.length) return ["unknown", `沒有已確認可接守${POS_ZH[outPos]}的紀錄；需人工確認`, 'unconfirmed'];
      replacement = cover[0];
      msg = `需由 ${label(replacement)} 接守${POS_ZH[outPos]}（再消耗 1 名板凳）`; status = 'warn';
    }
    if (outPos === "C" && !benchAfter.some(b=>b!==inName&&b!==replacement&&eligible(b,"C"))) {
      msg += "；之後板凳已無備用捕手";
      if (status === "ok") status = "warn";
    }
    return [status, msg, replacement?'replacement':'direct'];
  }
  function previewBenchFielding(outPos, players, label=id=>id) {
    const byId = new Map(players.map(player=>[player.name,player]));
    const names = [...byId.keys()];
    // The roster already includes position thresholds and the extra catcher rule.
    const eligible = (id,pos) => pos==='C' ? byId.get(id)?.catcher===true : Object.hasOwn(byId.get(id)?.positions||{},pos);
    if (!Object.hasOwn(POS_ZH,outPos)) return names.map(name=>({name,status:'unknown',reason:'請先確認現任守位。'}));
    return names.map(name=>{
      const [status,reason] = defensePlan(outPos,name,names.filter(id=>id!==name),eligible,label);
      return {name,status,reason};
    });
  }

  // ---------- 疲勞 ----------
  function penalty(pc, starter) {
    if (!starter || pc == null) return 0;
    const pts = M.fatigue.curve;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const last = xs.length - 1;
    if (pc <= xs[last]) {
      if (pc <= xs[0]) return ys[0];
      for (let i = 1; i <= last; i++) if (pc <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (pc - xs[i - 1]) / (xs[i] - xs[i - 1]);
    }
    const slope = last > 0 ? (ys[last] - ys[last - 1]) / (xs[last] - xs[last - 1]) : 0;
    return Math.min(M.fatigue.cap, ys[last] + slope * (pc - xs[last]));
  }
  function outlook(pc, starter, nBatters) {
    pc = pc || 0;
    let total = 0;
    for (let i = 0; i < nBatters; i++) total += penalty(pc + M.ppa * i, starter);
    let warn = null;
    if (starter && pc >= 90) warn = `先發 ${pc} 球`;
    else if (!starter && pc >= M.fatigue.reliever_warn) warn = `後援 ${pc} 球（資料不足未調整）`;
    return [total, warn];
  }
  function isStarter(pitcher) {
    for (const t of M.teams) {
      const p = M.rosters[t].pitchers.find((x) => x.name === pitcher);
      if (p) return p.role === "先發";
    }
    return false;
  }

  // ---------- 價值分數（1–100 百分位）----------
  function valueScore(v, pool, higherBetter = true) {
    if (!pool.length) return null;
    let beat = 0, eq = 0;
    for (const x of pool) { if (x === v) eq++; else if (higherBetter ? x < v : x > v) beat++; }
    // Match Python round(): exact half ties go to the even integer.
    const raw=1+99*(beat+.5*eq)/pool.length, floor=Math.floor(raw);
    const rounded=raw-floor===.5?(floor%2===0?floor:floor+1):Math.round(raw);
    return Math.max(1,Math.min(100,rounded));
  }
  // 近況偏離（每打席得分值；打者正值＝近期較好，投手正值＝近期較差），權重由使用者設定（預設 0）
  function recentForm(name, who) {
    const t = M.recent && M.recent[who];
    return t && t[name] != null ? t[name] * M.ppa : 0;
  }
  // 連續登板疲勞（每打席額外失分值）：使用者設定，資料上估不出顯著影響，預設 0
  function streakPenalty(streak, opts) {
    if (streak >= 2) return +opts.fatigue_d3 || 0;
    if (streak === 1) return +opts.fatigue_d2 || 0;
    return 0;
  }
  function ensembleRel(name, bh, pitcher, rw = 0) {
    const r = matchup(name, bh, pitcher), g = mlRel(name, pitcher), w = M.ml ? M.ml.w : 0;
    const adj = rw ? rw * recentForm(name, "bat") : 0;
    return { rel: (g == null ? r.rel_pa : (1 - w) * r.rel_pa + w * g) + adj, r, g };
  }
  function ensembleRuns(pitcher, batters, rw = 0) {
    const ph = hand(M.phand[pitcher]), w = M.ml ? M.ml.w : 0;
    const adj = rw ? rw * recentForm(pitcher, "pit") * batters.length : 0;
    return batters.reduce((s, b) => {
      const h = matchup(b, batHand(b, ph), pitcher).per_pa, g = mlAbs(b, pitcher);
      return s + (g == null ? h : (1 - w) * h + w * g);
    }, 0) + adj;
  }
  const poolCache = new Map();
  function cachedPool(key, compute) {
    if (poolCache.has(key)) {
      const value = poolCache.get(key);
      poolCache.delete(key);
      poolCache.set(key, value);
      return value;
    }
    const value = compute();
    if (poolCache.size >= 256) poolCache.delete(poolCache.keys().next().value);
    poolCache.set(key, value);
    return value;
  }
  function hitterPool(pitcher, phand, rw = 0) {
    const k = JSON.stringify(["H", pitcher, phand, rw]);
    return cachedPool(k, () => M.pools.hitters.map((n) => ensembleRel(n, batHand(n, phand), pitcher, rw).rel));
  }
  function relieverPool(batters, rw = 0) {
    const k = JSON.stringify(["P", batters, rw]);
    return cachedPool(k, () => M.pools.relievers.map((p) => ensembleRuns(p, batters, rw)));
  }

  // ---------- 評估 ----------
  function evaluatePinchHit(row, due, duePos, bench, rw = 0) {
    const slope = runToWin(row.inning, row.half, row.bat_score, row.fld_score, row.bases, row.outs);
    const pool = hitterPool(row.pitcher, row.phand, rw);
    const out = [due, ...bench].map((name) => {
      const bh = batHand(name, row.phand);
      const { rel, r, g } = ensembleRel(name, bh, row.pitcher, rw);
      const rec = {
        角色: name === due ? "現任" : "代打", 球員: name, 打擊: bh, 價值分數: valueScore(rel, pool),
        預估勝率: rel * slope * 100, 誤差: r.se_pa * slope * 100, 每打席得分值: rel, 階層式: r.rel_pa, 機器學習: g,
        本身能力: r.skill_pa - r.fit_pa, 球路適性: r.fit_pa, 左右優勢: r.platoon_pa, 樣本球數: r.n,
        近況: rw ? recentForm(name, "bat") : null, 近況權重: rw,
        可守: positionsOf(name).join(",") || "-", 投手對此側樣本:r.mix_n, 比較池人數:pool.length,
        資料警示:[!['L','R','S'].includes(M.bhand[name]) ? '打者手別未記錄，採雙側平均估計' : '', hand(M.phand[row.pitcher])==='U' ? '投手手別未記錄，採雙側平均估計' : '', !r.mix_n ? '投手對此侧球路採聯盟回退' : ''].filter(Boolean).join('；'),
      };
      if (name !== due) [rec.守備, rec.守備說明, rec.fielding_action] = defensePlan(duePos, name, bench.filter((b) => b !== name));
      else [rec.守備, rec.守備說明] = ["ok", `目前守${POS_ZH[duePos] || duePos}`];
      rec.可信度 = r.n >= 1500 ? "高" : r.n >= 500 ? "中" : "低";
      return rec;
    });
    const base = out[0].預估勝率;
    out.forEach((r) => (r.相對現任 = r.預估勝率 - base));
    // 數值差距小於 1e-12 視為同分，依球員 ID 排序，讓網站與 Python 的同分順序一致
    const rest = out.slice(1).sort((a, b) => (Math.round(b.預估勝率 * 1e12) - Math.round(a.預估勝率 * 1e12)) || (a.球員 < b.球員 ? -1 : a.球員 > b.球員 ? 1 : 0));
    return { rows: [out[0], ...rest], slope };
  }
  function comparePitchers(left, right, estimate) {
    const difference = Math.round(estimate(left) * 1e12) - Math.round(estimate(right) * 1e12);
    return difference || (left.投手 < right.投手 ? -1 : left.投手 > right.投手 ? 1 : 0);
  }
  function bullpenFatigueSensitivity(rows, leverage, threshold) {
    if (!Array.isArray(rows) || !Number.isFinite(leverage) || leverage < 0 ||
        !Number.isFinite(threshold) || threshold <= 0) return null;
    const current = rows.find(row => row.角色 === '場上');
    const candidates = rows.filter(row => row.角色 === '牛棚');
    if (!current || !candidates.length) return null;
    const pool = [current, ...candidates];
    if (pool.some(row => !Number.isFinite(row.預估失分) || !Number.isFinite(row.疲勞調整)) ||
        !pool.some(row => row.疲勞調整 !== 0)) return null;
    // Keep the published ranking and exact delta for the official calculation.
    const official = candidates[0];
    if (!Number.isFinite(official.守方勝率增減)) return null;
    const baseRuns = row => row.預估失分 - row.疲勞調整;
    const bestWithoutFatigue = candidates.reduce((first, next) => comparePitchers(first, next, baseRuns) <= 0 ? first : next);
    const decision = (row, delta) => ({ pitcher:row.投手, delta, replacement:delta >= threshold ? row.投手 : null });
    const withFatigue = decision(official, official.守方勝率增減);
    const withoutFatigue = decision(bestWithoutFatigue, (baseRuns(current) - baseRuns(bestWithoutFatigue)) * leverage);
    return { current: current.投手, withFatigue, withoutFatigue,
      changesRecommendation: withFatigue.replacement !== withoutFatigue.replacement };
  }
  function evaluateBullpen(row, nextBatters, pen, pc, starter, opts = {}) {
    const slope = runToWin(row.inning, row.half, row.bat_score, row.fld_score, row.bases, row.outs);
    const [fatRuns, fatWarn] = outlook(pc, starter, nextBatters.length);
    const rw = +opts.recent_weight || 0, streaks = opts.streaks || {};
    const pool = relieverPool(nextBatters, rw);
    const rows = [row.pitcher, ...pen.filter((p) => p !== row.pitcher)].map((pit) => {
      const ph = hand(M.phand[pit]);
      const cur = pit === row.pitcher;
      const streak = +streaks[pit] || 0, penPa = streakPenalty(streak, opts);
      const form = rw ? recentForm(pit, "pit") : 0;
      const extra = (cur ? fatRuns : 0) + penPa * nextBatters.length;
      const hRuns = nextBatters.map(b => matchup(b, batHand(b, ph), pit).per_pa);
      const gRuns = nextBatters.map(b => mlAbs(b, pit));
      const blended = hRuns.map((h,i) => gRuns[i] == null ? h : (1 - M.ml.w) * h + M.ml.w * gRuns[i]);
      const runs = blended.reduce((total,value) => total + value, 0) + rw * form * nextBatters.length;
      const details = nextBatters.map((b,i) => ({batter:b,
        runs:blended[i] + rw * form,
        fatigue:(cur ? penalty((pc || 0) + M.ppa * i, starter) : 0) + penPa}));
      return {
        角色: cur ? "場上" : "牛棚", 投手: pit, 投: ph, 價值分數: valueScore(runs + extra, pool, false),
        預估失分: runs + extra, 疲勞調整: extra, 連投天數: streak, 近況: rw ? form : null,
        用球數: cur ? pc : 0, 樣本球數: Math.trunc(M.pit_all[pit] ? M.pit_all[pit][1] : 0),
        疲勞: [cur && fatWarn ? fatWarn : "", streak >= 2 ? `已連投 ${streak} 天` : ""].filter(Boolean).join("；") || "-",
        階層式:hRuns.reduce((s,v)=>s+v,0), 機器學習:gRuns.some(v=>v==null) ? null : gRuns.reduce((s,v)=>s+v,0),
        對決明細:details, 比較池人數:pool.length,
        資料警示:[hand(M.phand[pit])==='U' ? '投手手別未記錄，採雙側平均估計' : '', nextBatters.some(b=>!['L','R','S'].includes(M.bhand[b])) ? '部分打者手別未記錄，採雙側平均估計' : ''].filter(Boolean).join('；'),
      };
    });
    const curRuns = rows[0].預估失分;
    rows.forEach((r) => (r.守方勝率增減 = -(r.預估失分 - curRuns) * slope * 100));
    return [rows[0], ...rows.slice(1).sort((a, b) => comparePitchers(a, b, row => row.預估失分))];
  }
  function pitchMixPayload(pitcher) {
    const res = {};
    for (const h of ["R", "L"]) {
      const { m, n } = pitchMix(pitcher, h);
      res[h] = { n: Math.trunc(n), cells: Object.fromEntries(M.cells.map((c, i) => [c, m[i]])) };
    }
    return res;
  }

  /** 與 server.py /api/evaluate 相同的輸入輸出。 */
  function validateEvaluation(b) {
    if (!M) throw new Error('模型資料尚未載入');
    b={...b};
    // 與 server.py validate_evaluation 相同的範圍檢查；不合法時報錯，不悄悄退回聯盟平均
    const whole = (v) => { const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v; return typeof n === 'number' && Number.isInteger(n) ? n : NaN; };
    for (const [key, low, high] of [['inning', 1, 12], ['outs', 0, 2], ['bases', 0, 7], ['bat_score', 0, 99], ['fld_score', 0, 99]]) {
      const n = whole(b[key]);
      if (!(n >= low && n <= high)) throw new Error(key + ' 須為有效範圍內的整數');
      b[key] = n;
    }
    if (b.half !== 'away' && b.half !== 'home') throw new Error('局別無效');
    if (b.pitch_count != null && b.pitch_count !== '') {
      const n = whole(b.pitch_count);
      if (!(n >= 0 && n <= 160)) throw new Error('本場球數須介於 0 至 160');
      b.pitch_count = n;
    }
    if (b.date != null && b.date !== M.cutoff) throw new Error('自訂情境使用目前模型日期；歷史情境請用回放');
    if(b.starter!=null&&typeof b.starter!=='boolean')throw new Error('starter 須為布林值或 null');
    if (typeof b.due_pos !== "string" || !Object.hasOwn(POS_ZH, b.due_pos)) throw new Error("守位無效");
    for (const [key, high] of [["recent_weight",1], ["fatigue_d2",0.5], ["fatigue_d3",0.5]]) {
      const value = b[key];
      if (value != null && (!Number.isFinite(value) || value < 0 || value > high))
        throw new Error(key + " 須介於 0 至 " + high);
    }
    for (const key of ["bench", "pen", "next_batters", "streaks", "lineup_positions"]) {
      if (b[key] && Object.keys(b[key]).length > 60) throw new Error(key + " 名單無效");
    }
    if (Object.hasOwn(b, "next_batters") && (!Array.isArray(b.next_batters) || b.next_batters.length !== 3))
      throw new Error("接下來三棒須為三位有效且不同的打者");
    if (["bat_team","fld_team"].some(key => typeof b[key] !== "string" || !Object.hasOwn(M.rosters, b[key])))
      throw new Error("請選不同的有效球隊");
    const bat=M.rosters?.[b.bat_team],fld=M.rosters?.[b.fld_team];
    if(!bat||!fld||b.bat_team===b.fld_team)throw new Error('請選不同的有效球隊');
    const resolve=(value,pool)=>{
      if(typeof value!=='string')throw new Error('球員參數須為文字');
      if(pool.some(p=>p.name===value))return value;
      const ids=[...new Set(pool.filter(p=>p.display_name===value||p.aliases?.includes(value)||M.players?.[p.name]===value).map(p=>p.name))];
      if(ids.length!==1)throw new Error('球員名稱無法唯一辨識，請重新選取球隊與球員');
      return ids[0];
    };
    b.due=resolve(b.due,bat.hitters);b.pitcher=resolve(b.pitcher,fld.pitchers);
    for(const [field,pool] of [['bench',bat.hitters],['next_batters',bat.hitters],['pen',fld.pitchers]])if(Object.hasOwn(b,field)){
      if(!Array.isArray(b[field]))throw new Error('名單格式無效');
      b[field]=b[field].map(n=>resolve(n,pool));
      if(new Set(b[field]).size!==b[field].length)throw new Error('名單不能重複');
    }
    if(b.bench?.includes(b.due))throw new Error('現任打者不能同時列入板凳');
    for (const key of ["lineup_positions", "streaks"]) {
      if (!Object.hasOwn(b, key) || (key === "streaks" && b[key] == null)) continue;
      const mapping = b[key];
      if (!mapping || typeof mapping !== "object" || Array.isArray(mapping)) throw new Error(key + " 無效");
      const normalized = new Map();
      for (const [name, value] of Object.entries(mapping)) {
        const id = resolve(name, key === "streaks" ? fld.pitchers : bat.hitters);
        if (normalized.has(id)) throw new Error(key + " 球員重複");
        if (key === "streaks") {
          if (!Number.isInteger(value) || value < 0 || value > 10) throw new Error("連續登板天數須為 0 至 10 的整數");
        } else if (typeof value !== "string" || !Object.hasOwn(POS_ZH, value)) throw new Error("場上守位資料無效");
        normalized.set(id, value);
      }
      b[key] = Object.fromEntries(normalized);
    }
    b.bench ??= [];
    return b;
  }
  function evaluate(input) {
    const b = validateEvaluation(input);
    const row = {
      inning: +b.inning, half: b.half, bat_score: +b.bat_score, fld_score: +b.fld_score, bases: +b.bases, outs: +b.outs,
      pitcher: b.pitcher, phand: hand(M.phand[b.pitcher]), bat_team: b.bat_team, fld_team: b.fld_team, date: M.cutoff,
    };
    const rw = Math.min(1, Math.max(0, +b.recent_weight || 0));
    const ph = evaluatePinchHit(row, b.due, b.due_pos, b.bench, rw);
    const next = b.next_batters ?? [b.due];
    const starter = b.starter != null ? !!b.starter : isStarter(b.pitcher);
    const pc = b.pitch_count == null || b.pitch_count === "" ? null : +b.pitch_count;
    const pen = b.pen || [];
    return {
      situation: { ...row, pitch_count: pc, starter, due: b.due, due_pos: b.due_pos, due_pos_zh: POS_ZH[b.due_pos] || b.due_pos },
      actual: null, leverage: ph.slope * 100, league_leverage: M.slope_all * 100,
      pitch_mix: pitchMixPayload(row.pitcher), candidates: ph.rows,
      bullpen: { next, rows: evaluateBullpen(row, next, pen, pc, starter,
        { streaks: b.streaks || {}, fatigue_d2: b.fatigue_d2, fatigue_d3: b.fatigue_d3, recent_weight: rw }) }, model_cutoff: M.cutoff,
      method: M.ml ? "集成（階層式＋梯度提升樹）" : "階層式",
      ml_cutoff:M.ml ? M.cutoff : null, schema_version:2, training_version:M.training_version, engine_contract:5, batch_id:M.batch_id,
      availability:'人工勾選可用名單；請確認當日登錄、健康與已用人選',
      fielding_source:'截止日以前的完整球季守位紀錄與捕手經驗；不含當季整季守位',
    };
  }

  function detail(batter, pitcher) {
    if (!M) throw new Error('模型資料尚未載入');
    const known = (id, table) => typeof id === 'string' && Object.hasOwn(table, id);
    if (!known(batter, M.bhand) || !known(pitcher, M.phand)) throw new Error('球員名稱無法辨識，請重新選取球員');
    const ph = hand(M.phand[pitcher]);
    const bh = batHand(batter, ph);
    const r = matchup(batter, bh, pitcher);
    const bc = Object.hasOwn(M.bat_cell, batter) ? M.bat_cell[batter] : {};
    return {
      batter, pitcher, bhand: bh, phand: ph, mix_n: r.mix_n, n: r.n,
      cells: M.cells.map((c, i) => ({ cell: c, usage: r.mix[i], effect: r.cell_eff[i], whiff_dev: bc[c] ? bc[c][3] : 0, n: bc[c] ? bc[c][2] : 0 })),
      skill: r.skill_pa - r.fit_pa, fit: r.fit_pa, platoon: r.platoon_pa,
    };
  }

  return { load, evaluate, detail, bullpenFatigueSensitivity, previewBenchFielding, model: () => M };
})();
