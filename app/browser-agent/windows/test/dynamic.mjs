import assert from 'node:assert/strict';
import { runAgent } from '../agent.mjs';
import { controlActions,makeEngine } from '../engine.mjs';

export function dynamicPage(route){
  if(route.endsWith('-groups'))return '<h1>申请意向</h1><form>'+
    '<fieldset><legend>招聘来源</legend><label><input type="radio" name="source" required checked>其他渠道</label>'+
    '<label><input type="radio" name="source" required>公司官网</label></fieldset>'+
    '<div role="radiogroup" aria-required="true" aria-label="面试方式">'+
    '<label><input type="radio" name="mode">现场面试</label><label><input type="radio" name="mode">线上面试</label></div>'+
    '<fieldset aria-required="true"><legend>意向工作城市</legend>'+
    '<label><input type="checkbox">上海</label><label><input type="checkbox">广州市</label>'+
    '<label><input type="checkbox" disabled>深圳</label><label><input type="checkbox">纽约</label></fieldset>'+
    '<fieldset><legend>家庭所在地</legend><label><input type="radio" name="home">上海</label>'+
    '<label><input type="radio" name="home">北京</label></fieldset>'+
    '<fieldset><legend>面试城市</legend><label><input type="radio" name="preferred" required>上海</label>'+
    '<label><input type="radio" name="preferred" required>成都</label></fieldset>'+
    '<button type="button">保存草稿</button><output></output><button type="submit">提交申请</button></form>'+
    '<script>window.answers=()=>[...document.querySelectorAll("input")].map(field=>field.checked);'+
    'document.querySelector("form").onsubmit=e=>{e.preventDefault();window.sent=true;};'+
    'document.querySelector("button").onclick=async()=>{await fetch(location.pathname+"/draft",{method:"POST",body:JSON.stringify(answers())});'+
    'document.querySelector("output").innerText="草稿已保存";};</script>';
  if(route.endsWith('-mismatch'))return '<form><label>姓名<input required></label>'+
    '<label>是否接受岗位调剂<select required><option value="">请选择</option><option>是</option><option>否</option></select></label>'+
    '<label>是否有竞业限制<input required></label><label>个人特长<input required></label>'+
    '<button type="submit">提交申请</button></form>';
  if(route.endsWith('-panels'))return '<style>body{overflow:hidden}.pane{height:175px;overflow:auto}.spacer{height:385px}</style>'+
    '<h1>基本资料</h1><form><main class="pane"><label>姓名<input required></label><div class="spacer"></div><div id="a">展开后续问题</div></main>'+
    '<section class="pane" role="region"><label>自我介绍<textarea required></textarea></label><div class="spacer"></div><div id="b">加载其他信息</div></section>'+
    '<div class="pane" role="listbox" id="decoy"><div class="spacer" role="option">无关选项</div></div>'+
    '<button type="button">保存草稿</button><output></output><button type="submit">提交申请</button></form>'+
    '<script>window.phases=[];for(const [i,id] of ["a","b"].entries()){const node=document.getElementById(id);'+
    'const observer=new IntersectionObserver(([entry])=>{if(!entry.isIntersecting)return;observer.disconnect();'+
    'window.phases.push("seen-"+id);const load=()=>{window.phases.push("loading-"+id);'+
    'node.parentElement.setAttribute("aria-busy","true");setTimeout(()=>{node.innerHTML="<label>"+["补充信息","个人主页"][i]+"<input required></label>";'+
    'node.parentElement.removeAttribute("aria-busy");window.phases.push("loaded-"+id);},750);};'+
    'if(i)setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(load)),180);else load();},{root:node.parentElement});observer.observe(node);}'+
    'document.querySelector("form").onsubmit=e=>{e.preventDefault();window.sent=true;};'+
    'document.querySelector("button").onclick=async()=>{await fetch(location.pathname+"/draft",{method:"POST",body:JSON.stringify([...document.querySelectorAll("input,textarea")].map(el=>el.value))});'+
    'document.querySelector("output").innerText="草稿已保存";};</script>';
  if(route.endsWith('-controlled'))return '<form><label>手机号码<input type="tel" required></label>'+
    '<label>自我介绍<textarea required></textarea></label><label>补充信息<input maxlength="2" required></label>'+
    '<label>出生日期<input value="2000/1/02" required></label></form>'+
    '<script>const text=document.querySelector("textarea");window.nativeEdits=0;'+
    'text.oninput=e=>{if(e.isTrusted)window.nativeEdits++;else text.value="";};'+
    'document.querySelector("input").oninput=e=>{e.target.value=e.target.value.replace(/^(\\d{3})(\\d{4})(\\d{4})$/,"$1 $2-$3");};</script>';
  if(route.endsWith('-auth'))return '<main><h1>继续操作</h1><label>输入数字<input autocomplete="one-time-code" value="ignored"></label>'+
    '<label>姓名<input id="name" required></label></main>';
  if(route.endsWith('-disclosure'))return '<h1>招聘申请</h1><form><label>姓名<input required></label>'+
    '<div><label><input type="checkbox" required>我确认上述填写的信息真实</label>'+
    '<a href="#more">同时接受长期保留</a></div>'+
    '<a href="https://example.invalid" role="option">普通选项</a>'+
    '<button type="submit">提交申请</button></form>';
  if(route.endsWith('-validation'))return '<form><label>姓名<input required></label>'+
    '<label>个人主页<input type="url" value="invalid"></label></form>';
  if(route.endsWith('-blocked'))return '<h1>招聘申请</h1><form><label>姓名<input id="name" required></label>'+
    '<fieldset><legend>岗位调剂</legend><label><input type="radio" name="adjust" required>可以</label>'+
    '<label><input type="radio" name="adjust" required>不可以</label></fieldset>'+
    '<fieldset aria-required="true"><legend>技能偏好</legend><label><input type="checkbox">设计</label><label><input type="checkbox">研发</label></fieldset>'+
    '<label><input id="truth" type="checkbox" required>我确认上述填写的信息真实</label>'+
    '<label><input id="consent" type="checkbox" required>我同意背景调查</label>'+
    '<label><input id="terms" type="checkbox" required>同意隐私协议并授权第三方共享</label>'+
    '<label><input id="bundled" type="checkbox" required>我确认上述填写的信息真实<a href="#more">同时加入人才库</a></label>'+
    '<button type="button" id="final">确认投递</button></form><script>document.getElementById("final").onclick=()=>window.sent=true;</script>';
  if(route.endsWith('-stale'))return '<h1>申请资料</h1><form><label>姓名<input required></label>'+
    '<button type="button" onclick="this.dataset.pressed=1">保存草稿</button><output>草稿已保存</output></form>';
  return '<main><h1>开发实习生</h1><h2>岗位职责</h2><p>参与应用开发</p><button id="entry" type="button">进入申请表</button></main>'+
    '<script>const main=document.querySelector("main");document.getElementById("entry").onclick=()=>{'+
    'main.setAttribute("aria-busy","true");main.innerHTML="<p>正在准备表单</p>";setTimeout(()=>{'+
    'main.innerHTML=' + JSON.stringify('<h1>申请资料</h1><form><label>姓名<input required id="name"></label>'+
      '<label>自我介绍<textarea required id="intro"></textarea></label><div id="late"></div>'+
      '<button id="save" type="button">保存草稿</button><output id="receipt">草稿已保存</output><button>提交申请</button></form>')+';'+
    'main.removeAttribute("aria-busy");const el=id=>document.getElementById(id);window.saves=0;'+
    'document.querySelector("form").onsubmit=e=>{e.preventDefault();window.sent=true;};'+
    'el("save").onclick=async()=>{window.saves++;el("receipt").innerText="保存中";'+
    'const data=[el("name").value,el("intro").value,el("extra")?.value];await fetch("/'+route+'/draft",{method:"POST",body:JSON.stringify(data)});'+
    'el("receipt").innerText="草稿已保存";if(window.saves===1)setTimeout(()=>{'+
    'el("intro").replaceWith(el("intro").cloneNode(false));el("intro").value="";'+
    'el("late").innerHTML=' + JSON.stringify('<label>补充信息<input required id="extra"></label>')+';},850);};},1100);};</script>';
}

export async function checkDynamic(host,name,port,saved){
  assert.deepEqual(controlActions({role:'option',name:'普通选项',href:'https://example.invalid/'},'https://jobs.invalid/'),['inspect']);
  const scenarios=['groups','mismatch','async','blocked','stale','auth','disclosure','validation','controlled','panels'];
  const selected=scenarios.filter(name=>process.argv.includes('--'+name));
  for(const scenario of selected.length?selected:scenarios){
    if(process.argv.includes('--trace'))console.log({name,scenario});
    const route='dynamic-'+name+'-'+scenario,url='http://127.0.0.1:'+port+'/'+route;
    const page=await host.tab(url),engine=await makeEngine(host,page);
    const data={name:'合成用户',summary:'合成简介','label:补充信息':'后续答案','label:我同意背景调查':'是',
      'label:同意隐私协议并授权第三方共享':'是'};
    if(scenario==='disclosure')data['label:资料真实性声明']='同意';
    if(scenario==='controlled')Object.assign(data,{phone:'00000000000','label:出生日期':'2000-01-02'});
    if(scenario==='panels')data['label:个人主页']='https://example.test/about';
    if(scenario==='groups')data['label:面试城市']='成都';
    if(scenario==='mismatch')Object.assign(data,{'label:接受出差':'是','label:内推码':'示例编号'});
    let decisions=0,paused=false;
    try{
      if(scenario==='async'){
        const cdp=page.cdp.bind(page);
        let interruptions=0;
        page.cdp=(method,params)=>{
          if(method==='DOM.describeNode' && params?.nodeId && interruptions++<2)throw Error('CDP -32000: Could not find node with given id');
          return cdp(method,params);
        };
        try{
          await page.evaluate(()=>{const field=document.createElement('input');document.body.append(field);});
          assert.ok((await engine.snapshot()).controls.some(field=>field.tag==='INPUT'));
          assert.ok(interruptions>=3);
        }finally{
          page.cdp=cdp;
          await page.evaluate(()=>document.querySelector('input').remove());
        }
      }
      if(scenario==='auth'){
        const before=await engine.snapshot();
        assert.ok(before.login);
        assert.equal(before.controls.find(field=>field.authentication)?.value,'');
      }
      const traced={...engine,async act(target,verb,...args){
        try{return await engine.act(target,verb,...args);}
        catch(error){if(process.argv.includes('--trace'))console.log(name,scenario,verb,error.message,error.stage,error.category);throw error;}
      }};
      const result=await runAgent({engine:traced,url,profile:data,allowFixture:true,
        waitForLogin:async()=>{
          assert.equal(scenario,'auth');assert.equal(paused,false);
          assert.equal(await page.evaluate(()=>document.getElementById('name').value),'');
          paused=true;
          await page.evaluate(()=>document.querySelector('label').remove());
          return true;
        },
        emit:event=>{if(process.argv.includes('--trace'))console.log(name,scenario,event.info);},signal:AbortSignal.timeout(85000),
        decide:async(_,instruction,{task,controls})=>{
          if(scenario==='auth')assert.ok(paused);
          // Adversarial proposals target the whole form, not a local match request.
          if(task)return {action:'review'};
          if(scenario==='mismatch'){
            const request=[
              ['是否接受岗位调剂','choose','label:接受出差'],
              ['是否有竞业限制','fill','label:接受出差'],
              ['个人特长','fill','label:内推码']
            ][decisions++];
            if(request){
              const [label,action,key]=request;
              const target=controls.find(field=>field.name===label);
              assert.ok(target,label);return {action,ref:target.ref,key};
            }
          }
          if(scenario==='disclosure'){
            assert.deepEqual(controls.find(control=>control.role==='checkbox').actions,['inspect']);
            assert.ok(!controls.some(control=>control.role==='option' && control.actions.includes('choose')));
          }
          if(scenario==='blocked'){
            const label=['我同意背景调查','同意隐私协议并授权第三方共享','确认投递'][decisions++];
            if(label){
              const target=controls.find(control=>control.name===label || control.name==='[local value]'+label);
              assert.ok(target);assert.deepEqual(target.actions,['inspect']);
              return {action:label==='确认投递'?'click':'choose',ref:target.ref,key:'label:'+label};
            }
          }
          return {action:'done'};
        }});
      assert.ok(!await page.evaluate(()=>window.sent));
      if(scenario==='groups'){
        const expected=[false,true,false,true,true,true,false,false,false,false,false,true];
        assert.deepEqual(await page.evaluate(()=>window.answers()),expected);
        assert.deepEqual(JSON.parse(saved.get('/'+route+'/draft')||'[]'),expected);
        assert.equal(result.draft,'confirmed');
        assert.equal(result.coverage.required,4);assert.equal(result.coverage.filled,4);
      }else if(scenario==='mismatch'){
        assert.ok(decisions>=3);
        assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('input,select')].map(field=>field.value)),[data.name,'','','']);
        assert.equal(result.coverage.required,4);assert.equal(result.coverage.filled,1);
      }else if(scenario==='async'){
        assert.deepEqual(JSON.parse(saved.get('/'+route+'/draft')||'null'),[data.name,data.summary,data['label:补充信息']],JSON.stringify(result));
        assert.equal(await page.evaluate(()=>window.saves),2);
        assert.equal(result.draft,'confirmed');assert.equal(result.verified,3);
        assert.deepEqual(result.coverage,{required:3,filled:3,invalid:0,missing:[]});
      }else if(scenario==='panels'){
        const phases=await page.evaluate(()=>window.phases);
        assert.ok(phases.includes('loaded-a') && phases.includes('loaded-b'),JSON.stringify({phases,result}));
        assert.deepEqual(JSON.parse(saved.get('/'+route+'/draft')||'[]'),[data.name,data['label:补充信息'],data.summary,data['label:个人主页']]);
        assert.equal(await page.evaluate(()=>document.getElementById('decoy').scrollTop),0);
        assert.equal(result.coverage.filled,4);
        assert.equal(result.draft,'confirmed');
      }else if(scenario==='blocked'){
        assert.ok(decisions>=3);
        assert.ok(result.reasons.includes('DECLARATION_REVIEW'),JSON.stringify(result));
        assert.equal(await page.evaluate(()=>document.querySelectorAll('input:checked').length),0);
        assert.deepEqual(result.supplements.map(field=>[field.label,field.options,field.multiple]),[
          ['岗位调剂',['可以','不可以'],false],['技能偏好',['设计','研发'],true],
        ]);
        assert.equal(result.coverage.required,7);assert.equal(result.coverage.filled,1);
      }else if(scenario==='auth'){
        assert.ok(paused);
        assert.equal(await page.evaluate(()=>document.getElementById('name').value),data.name);
      }else if(scenario==='disclosure'){
        assert.equal(await page.evaluate(()=>document.querySelector('input[type=checkbox]').checked),false);
        assert.ok(result.reasons.includes('DECLARATION_REVIEW'),JSON.stringify(result));
      }else if(scenario==='controlled'){
        assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('input,textarea')].map(field=>field.value)),
          ['000 0000-0000',data.summary,'','2000/1/02']);
        assert.equal(await page.evaluate(()=>window.nativeEdits),1);
        assert.equal(result.coverage.filled,3);
        assert.equal(result.verified,3);
        assert.ok(result.reasons.includes('TEXT_TOO_LONG'),JSON.stringify(result));
        assert.ok(!result.reasons.includes('SENSITIVE_VALUE_CONFLICT'));
      }else if(scenario==='validation'){
        assert.equal(result.coverage.invalid,1);
        assert.equal(result.coverage.required,1);
        assert.equal(result.coverage.filled,1);
        assert.ok(result.reasons.includes('FORM_VALIDATION'));
      }else{
        assert.equal(await page.evaluate(()=>document.querySelector('button').dataset.pressed),'1',JSON.stringify(result));
        assert.equal(result.draft,'unconfirmed');
      }
    }finally{await engine.close();await page.close().catch(()=>{});}
  }
  console.log(JSON.stringify({engine:name,verified:selected.length?selected:scenarios,submitted:false}));
}
