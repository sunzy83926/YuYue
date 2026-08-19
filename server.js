// 体验预约填报 - Node 后端
// 提供：静态文件托管 + 提交/查询/导出 API，数据存于 data/records.json
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'records.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const PORT = process.env.PORT || 3000;

const DURATION = 12;       // 单次体验时长(分钟)
const BUFFER = 3;          // 上一位结束后准备缓冲(分钟)
const MIME = {'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json','.ico':'image/x-icon'};

// ---------- 工具 ----------
function pad(n){ return String(n).padStart(2,'0'); }
function toMin(hhmm){ const [h,m]=hhmm.split(':').map(Number); return h*60+m; }
function addMinutes(hhmm,add){ let t=toMin(hhmm)+add; t=((t%1440)+1440)%1440; return pad(Math.floor(t/60))+':'+pad(t%60); }

function getBusinessWindow(dateStr){
  const [Y,M,D]=dateStr.split('-').map(Number);
  const w=new Date(Y,M-1,D).getDay(); // 0=周日..6=周六
  const inWinter=(M>=9)||(M<=5);
  const close=(inWinter && !(w===5||w===6))?'20:50':'21:20';
  return {open:'09:30',close};
}
function timeInWindow(dateStr,t){
  const {open,close}=getBusinessWindow(dateStr);
  const m=toMin(t);
  return m>=toMin(open) && m<=toMin(close) && m%15===0;
}

// ---------- 数据 ----------
function loadRecords(){
  try{ return JSON.parse(fs.readFileSync(DATA_FILE,'utf8'))||[]; }catch(e){ return []; }
}
function saveRecords(arr){
  if(!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR,{recursive:true});
  fs.writeFileSync(DATA_FILE, JSON.stringify(arr,null,2),'utf8');
}
function loadConfig(){
  try{ return JSON.parse(fs.readFileSync(CONFIG_FILE,'utf8'))||{}; }catch(e){ return {}; }
}
function saveConfig(cfg){
  if(!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR,{recursive:true});
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg),'utf8');
}

// 判断时间是否不可约（已被占用 或 落在某条记录截止+缓冲内）
function timeUnavailable(records,date,t){
  const startMin=toMin(t);
  return records.some(r=>{
    if(r.date!==date) return false;
    if(r.time===t) return true;
    const bufEnd=toMin(r.endTime)+BUFFER;
    return startMin<bufEnd && (startMin+DURATION)>toMin(r.time);
  });
}

// ---------- 静态文件 ----------
function serveStatic(req,res){
  let p=decodeURIComponent(url.parse(req.url).pathname);
  if(p==='/') p='/index.html';
  const fp=path.join(ROOT,p);
  // 防目录穿越
  if(!fp.startsWith(ROOT)){ res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(fp,(err,data)=>{
    if(err){ res.writeHead(404); res.end('404'); return; }
    res.writeHead(200,{'Content-Type':MIME[path.extname(fp)]||'application/octet-stream'});
    res.end(data);
  });
}

function sendJSON(res,code,obj){
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(obj));
}

// ---------- 主服务 ----------
const server=http.createServer((req,res)=>{
  const u=url.parse(req.url,true);
  const p=u.pathname;

  // 提交预约
  if(p==='/api/submit' && req.method==='POST'){
    let body='';
    req.on('data',c=>body+=c);
    req.on('end',()=>{
      let name,phone,date,time;
      try{ const o=JSON.parse(body); name=o.name; phone=o.phone; date=o.date; time=o.time; }catch(e){ return sendJSON(res,400,{ok:false,msg:'数据格式错误'}); }
      if(!name||!name.trim()) return sendJSON(res,400,{ok:false,msg:'请填写姓名'});
      if(!/^\d{11}$/.test(phone||'')) return sendJSON(res,400,{ok:false,msg:'请填写正确的11位手机号'});
      if(!time) return sendJSON(res,400,{ok:false,msg:'请选择预约时间'});
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')) return sendJSON(res,400,{ok:false,msg:'日期错误'});
      if(!timeInWindow(date,time)) return sendJSON(res,400,{ok:false,msg:'预约时间不在可约范围内'});

      const records=loadRecords();
      if(timeUnavailable(records,date,time)) return sendJSON(res,409,{ok:false,msg:'您预约的时间不可用，请重新填写'});
      if(records.some(r=>r.date===date && r.phone===phone)) return sendJSON(res,409,{ok:false,msg:'该手机号今日已预约，每人每天仅可预约1次'});

      const rec={ name:name.trim(), phone, date, time, endTime:addMinutes(time,DURATION), createdAt:new Date().toLocaleString('zh-CN') };
      records.push(rec);
      saveRecords(records);
      sendJSON(res,200,{ok:true,record:rec});
    });
    return;
  }

  // 查询全部记录（管理员）
  if(p==='/api/records' && req.method==='GET'){
    return sendJSON(res,200,{ok:true,records:loadRecords()});
  }

  // 读取运营配置（标题/提醒）
  if(p==='/api/config' && req.method==='GET'){
    return sendJSON(res,200,{ok:true,config:loadConfig()});
  }
  // 保存运营配置（标题/提醒）
  if(p==='/api/config' && req.method==='POST'){
    let body='';
    req.on('data',c=>body+=c);
    req.on('end',()=>{
      let title,reminder;
      try{ const o=JSON.parse(body); title=o.title; reminder=o.reminder; }catch(e){ return sendJSON(res,400,{ok:false,msg:'数据格式错误'}); }
      const cfg=loadConfig();
      cfg.title=(title||'').toString();
      cfg.reminder=(reminder||'').toString();
      saveConfig(cfg);
      sendJSON(res,200,{ok:true,config:cfg});
    });
    return;
  }

  // 导出 CSV（管理员下载）
  if(p==='/api/export.csv' && req.method==='GET'){
    const records=loadRecords();
    const header=['姓名','手机号','日期','预约时间','截止时间','提交时间'];
    const esc=v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"';
    let csv='﻿'+header.map(esc).join(',')+'\n';
    records.forEach(r=>csv+=[r.name,r.phone,r.date,r.time,r.endTime,r.createdAt].map(esc).join(',')+'\n');
    res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="records.csv"'});
    return res.end(csv);
  }

  // 清空服务器记录（管理员）
  if(p==='/api/clear' && req.method==='POST'){
    saveRecords([]);
    return sendJSON(res,200,{ok:true});
  }

  serveStatic(req,res);
});

const HOST = '0.0.0.0';
server.listen(PORT, HOST, () => {
  console.log('READY pid=' + process.pid + ' port=' + PORT + ' host=' + HOST);
  console.log('boot ok at http://localhost:' + PORT);
});
