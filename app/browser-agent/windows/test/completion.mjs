import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runAgent} from '../agent.mjs';
import {jobIdentity} from '../entry.mjs';
import {questionProgress} from '../form-fields.mjs';
import {experiencePlan, existingExperienceOrder, recordFieldKeys, recordValue} from '../experiences.mjs';
import {checkPermission} from '../form-fields.mjs';
import {inputValue,matchingChoices,sameExam,splitDateRange} from '../choices.mjs';
import {drivePicker} from '../picker.mjs';

const url='https://example.test/apply';
test('derive local listing names only from credible headers or titles',()=>{
  assert.deepEqual(jobIdentity({company:'青禾智能',position:'AI 工程师【校招】',title:'别家公司-校园招聘'}),
    {company:'青禾智能',position:'AI 工程师【校招】'});
  assert.deepEqual(jobIdentity({title:'开发工程师-示例科技-校园招聘'}),{position:'开发工程师',company:'示例科技'});
  assert.deepEqual(jobIdentity({title:'Front-end Engineer | Example Inc. | Careers',heading:'申请表'}),
    {position:'Front-end Engineer',company:'Example Inc.'});
  assert.deepEqual(jobIdentity({title:'求职申请',company:'@example',position:'个人信息',heading:'工作经历 · 开发工程师'}),{});
  assert.deepEqual(jobIdentity({position:'3cdfa432-0000-0000-0000-000000000000',company:'<img src=x>'}),{});
  assert.deepEqual(jobIdentity({position:'加载中…',title:'岗位申请 - 校园招聘'}),{});
  assert.deepEqual(jobIdentity({title:'前端开发 | 平台工程师 | 申请表'}),{});
});
test('question counts keep incomplete dates and separate repeated records distinct',()=>{
  const controls=[1,2].flatMap(position=>['start','end'].flatMap(side=>['year','month'].map(unit=>({
    required:true,experience:{category:'教育经历',position},dateSegment:{side,unit},
    hasValue:!(position===2 && side==='end' && unit==='month')
  }))));
  assert.deepEqual(questionProgress({required:8,filled:7},controls),{required:2,filled:1});
  assert.deepEqual(questionProgress({required:8,filled:7},controls,['resume']),{required:3,filled:1});
});
const field=(ref,name,value='',overrides={})=>({id:ref,ref,name,heading:'申请资料',value,
  type:'text',role:'textbox',tag:'INPUT',required:true,...overrides});
const truth=()=>field('truth','我确认以上信息真实','',{role:'checkbox',type:'checkbox',multiple:true});
const next=()=>field('go','下一步','',{tag:'BUTTON',isButton:true,type:'button',role:'button',
  required:false,step:{nextLabel:'下一页',fromId:'first'}});
const done=()=>({action:'done'});
const jump=()=>({action:'click',ref:'go'});
async function simulate(controls,profile,{decide=done,after,sharedTab=false}={}){
  const calls=[];
  let reads=0;
  const engine={sharedTab,snapshot:async()=>{
    reads++;
    return {url,body:'招聘申请',controls:structuredClone(controls)};
  },act:async(target,action,value,page,options)=>{
    assert.equal(page,url);
    const live=controls.find(item=>item.id===target.id);
    calls.push({name:target.name,action,reads});
    if(action==='fill'){
      assert.ok(!live.value || options.replacePrefilled && live.value===target.value);
      live.value=value;
    }else if(action==='choose' && live.tag==='SELECT'){
      const [choice]=matchingChoices(live,value);
      assert.ok(choice);
      live.value=live.selectedText=choice;
    }else if(action==='choose')live.checked=true;
    else if(target.step)controls.splice(0,controls.length,field('second','个人简介','示例简介'));
    else assert.fail('unexpected action');
    after?.(target,controls);
  }};
  const result=await runAgent({engine,url,profile,emit:()=>{},signal:AbortSignal.timeout(15000),
    decide:async(_,system,input)=>decide(input)});
  return {result,calls,controls};
}

const identityRow=heading=>[
  field('s','姓','',{heading,pairedName:true,neighbours:['名','手机号']}),
  field('g','名','',{heading,pairedName:true,neighbours:['姓','手机号']})
];
const classify=(input,decision)=>({decisions:input.items.map(item=>({ref:item.ref,decision}))});

test('model interprets an unfamiliar owner before exact matches, declarations and steps',async()=>{
  const profile={name:'顾川',summary:'示例简介','label:资料真实性声明':'是'};
  for(const decision of ['applicant','other']){
    const fields=[...identityRow('材料领取方'),field('p','个人简介'),truth(),next()];
    let queries=0;
    const {result,calls}=await simulate(fields,profile,{decide:input=>{
      if(input.task!=='fieldContext')return done();
      assert.deepEqual(fields.slice(0,2).map(c=>c.value),['','']);
      assert.equal(input.items.length,2);
      assert.ok(input.items.every(q=>q.sections.includes('材料领取方')));
      for(const text of ['顾川','示例简介'])assert.ok(!JSON.stringify(input).includes(text));
      queries++;
      return classify(input,decision);
    }});
    assert.equal(queries,1);
    if(decision==='applicant'){
      assert.deepEqual(calls.map(c=>c.name),['姓','名','个人简介','我确认以上信息真实','下一步']);
    }else{
      assert.deepEqual(calls.map(c=>c.name),['个人简介']);
      assert.deepEqual(result.questions,{required:4,filled:1});
      assert.equal(result.reviewItems.filter(item=>item.code==='FIELD_CONTEXT_REVIEW').length,2);
      assert.ok(!result.supplements);
    }
  }
});

test('partial or inconsistent ownership cannot authorize half a name or force consent',async()=>{
  for(const answer of [
    [{ref:'s',decision:'applicant'}],
    [{ref:'s',decision:'applicant'},{ref:'g',decision:'other'}],
    [{ref:'s',decision:'applicant'},{ref:'g',decision:'applicant'},{ref:'g',decision:'applicant'}],
    [{ref:'s',decision:'applicant',value:'unsupported'},{ref:'g',decision:'applicant'}],
    [{ref:'stale',decision:'applicant'}]
  ]){
    const {result,calls}=await simulate([...identityRow('本人资料'),field('p','个人简介','示例'),truth()],
      {name:'顾川',summary:'示例','label:资料真实性声明':'是'},
      {decide:input=>input.task==='fieldContext'?{decisions:answer}:{action:'fill',ref:'s',key:'label:姓'}});
    assert.deepEqual(calls,[]);
    assert.equal(result.questions.filled,1);
  }
});

test('a shared surname or country does not equate two identities, but an entire copied name needs review',async()=>{
  for(const same of [false,true]){
    const relative=identityRow('父亲信息').map((c,i)=>({...c,pairedName:false,nameGroup:'parent',value:i?(same?'川':'岚'):'顾'}));
    const fields=[field('p','姓名'),...relative,field('loc','国家 / 地区','中国',{heading:'学校地址'}),truth()];
    const {result,calls}=await simulate(fields,{name:'顾川','label:国家 / 地区':'中国','label:资料真实性声明':'是'},
      {decide:input=>input.task==='fieldContext'?{decisions:input.items.map(q=>({ref:q.ref,decision:q.ref==='p'?'applicant':'other'}))}:done()});
    assert.deepEqual(calls.map(c=>c.name),same?['姓名']:['姓名','我确认以上信息真实']);
    assert.deepEqual(result.questions,{required:5,filled:same?2:5});
    assert.equal(result.reviewItems.filter(q=>q.code==='FIELD_CONTEXT_REVIEW').length,same?2:0);
  }
});

test('retry only missing context answers, leave review alone and respect the pair on each row',async()=>{
  const fields=[...identityRow('材料领取方'),...identityRow('材料领取方')].map((c,i)=>
    ({...c,ref:c.ref+i,id:c.ref+i,nameGroup:i<2?'first':'second'}));
  const queries=[];
  const {calls,result}=await simulate(fields,{name:'顾川'},{decide:input=>{
    if(input.task!=='fieldContext')return done();
    queries.push(input.items.map(q=>q.ref));
    assert.ok(fields.every(c=>!c.value));
    return queries.length===1?{decisions:[
      {ref:'s0',decision:'applicant'},{ref:'g1',decision:'review'},{ref:'g3',decision:'applicant'}
    ]}:classify(input,'applicant');
  }});
  assert.deepEqual(queries,[['s0','g1','s2','g3'],['s2']]);
  assert.deepEqual(fields.map(c=>c.value),['','','顾','川']);
  assert.deepEqual(calls.map(c=>c.name),['姓','名']);
  assert.deepEqual(result.questions,{required:4,filled:2});
});

test('a persistent format error is bounded and does not stop an independent answer',async()=>{
  let queries=0;
  const {calls,result}=await simulate([...identityRow('申请人'),field('p','个人简介'),truth()],
    {name:'顾川',summary:'示例','label:资料真实性声明':'是'},{decide:input=>{
      if(input.task!=='fieldContext')return done();
      queries++;
      throw Error('MODEL_FORMAT');
    }});
  assert.equal(queries,2);
  assert.deepEqual(calls.map(c=>c.name),['个人简介']);
  assert.deepEqual(result.questions,{required:4,filled:1});
});

test('an authorized contact has its own facts even alongside a split applicant name',async()=>{
  const fields=[...identityRow('Personal preferences'),field('p','姓名','',{heading:'紧急联系人'})];
  await simulate(fields,{name:'顾川','label:紧急联系人':'示例联系人'},{decide:input=>{
    if(input.task!=='fieldContext')return done();
    assert.deepEqual(input.items.map(q=>q.ref),['s','g']);
    return classify(input,'applicant');
  }});
  assert.deepEqual(fields.map(c=>c.value),['顾','川','示例联系人']);
});

test('changed owner invalidates even a valid reply for the same live field IDs',async()=>{
  const fields=identityRow('申请人');
  let queries=0;
  const {calls,result}=await simulate(fields,{name:'顾川'},{decide:input=>{
    if(input.task!=='fieldContext')return done();
    if(!queries++)for(const c of fields)c.heading='母亲资料';
    return classify(input,'applicant');
  }});
  assert.equal(queries,2);
  assert.deepEqual(calls,[]);
  assert.deepEqual(result.questions,{required:2,filled:0});
});

test('batch contextual questions, recheck changed hints only, and keep native and explicit requirements',async()=>{
  const controls=Array.from({length:14},(_,i)=>field(String(i),i===0?'渠道码（选填）':'编号 '+i,'',
    {masked:true,placeholder:'******',required:i===13,individuallyRequired:i===13}));
  const batches=[];
  const {result,calls}=await simulate(controls,{name:'顾川'},{decide:input=>{
    if(input.task!=='fieldContext')return done();
    batches.push(input.items.map(q=>q.ref));
    assert.ok(input.items.every(q=>q.kind==='requirement' && q.hints.includes('******')));
    if(batches.length===1)controls[3].warning='本轮申请必须提供';
    return {decisions:input.items.map(q=>({ref:q.ref,decision:q.ref==='0' ||
      q.hints.includes('本轮申请必须提供')?'required':'optional'}))};
  }});
  assert.deepEqual(batches,[Array.from({length:12},(_,i)=>String(i)),['3','12']]);
  assert.deepEqual(calls,[]);
  assert.deepEqual(result.questions,{required:2,filled:0});
});

test('a country selected by the user is never converted to a prompt by a model',async()=>{
  const country=field('country','国家 / 地区','0',{type:'select-one',tag:'SELECT',role:'combobox',
    firstSelected:true,firstOption:'日本',selectedText:'日本',opts:['日本','中国']});
  await assert.rejects(simulate([country],{'label:国家 / 地区':'中国'},{sharedTab:true,decide:input=>
    input.task==='fieldContext'?{decisions:[{ref:'country',decision:'applicant',first:'placeholder'}]}:done()}),
    /SENSITIVE_VALUE_CONFLICT/u);
  assert.equal(country.value,'0');
});

test('use the first chronological education and a single origin in application questions',async()=>{
  const fields=['最高学历','最高学位','学校名称','专业','户籍地','籍贯','现居地','家庭住址'].map((name,i)=>field(String(i+1),name));
  const {result}=await simulate(fields,{
    degree:'学士',school:'过期院校',major:'旧专业','label:户籍所在地':'甲市',
    location:'乙市','label:现居地/现家庭住址':'丙市',
    'label:教育经历[1].学校':'示例学院','label:教育经历[1].学历':'本科','label:教育经历[1].毕业时间':'2023-06',
    'label:教育经历[2].院校':'示例大学','label:教育经历[2].学位':'硕士','label:教育经历[2].专业名称':'电子工程',
    'label:教育经历[2].起止时间':'2023-09 至今'
  });
  assert.deepEqual(fields.map(f=>f.value),['研究生','硕士','示例大学','电子工程','甲市','甲市','乙市','丙市']);
  assert.equal(result.coverage.filled,fields.length);
});

test('reconcile stale resume facts before an authorized truth check',async()=>{
  const fields=[field('1','学校名称','甲校'),field('2','专业','历史'),truth()];
  const {result,calls}=await simulate(fields,{school:'甲校',major:'数学','label:资料真实性声明':'是'});
  assert.deepEqual(calls.map(c=>c.name),['专业','我确认以上信息真实']);
  assert.equal(fields[1].value,'数学');
  assert.equal(result.coverage.filled,3);
});

test('a conflicting credential blocks declaration and advancement, independent fields still work',async()=>{
  const fields=[field('1','学校名称','甲校'),field('2','最高学位','学士'),field('3','专业'),truth(),next()];
  const {result,calls}=await simulate(fields,{school:'甲校',major:'数学',degree:'硕士','label:资料真实性声明':'是'},
    {sharedTab:true,decide:jump});
  assert.deepEqual(calls.map(c=>c.name),['专业']);
  assert.ok(result.reasons.includes('EXISTING_VALUE_REVIEW'));
  assert.ok(result.browserReview.includes('最高学位'));
  assert.deepEqual(result.reviewItems.find(item=>item.label==='最高学位'),
    {label:'最高学位',section:'申请资料',code:'EXISTING_VALUE_REVIEW',required:true,present:true});
  assert.equal(result.reviewItems.find(item=>item.label==='我确认以上信息真实').code,'DECLARATION_PENDING');
  assert.equal(result.coverage.filled,2);
});

test('all next-step proposals finish answerable optional fields and re-observe the step',async()=>{
  const {result,calls}=await simulate([field('1','学校名称','甲校'),field('2','专业','',{required:false}),next()],
    {school:'甲校',major:'数学',summary:'示例简介'},{decide:input=>input.controls?.some(item=>item.ref==='go')?jump():done()});
  assert.deepEqual(calls.map(c=>c.name),['专业','下一步']);
  assert.ok(calls[1].reads>=3);
  assert.equal(result.status,'review');
});

test('an optional unanswered profile question stays visible before a declaration or next page',async()=>{
  for(const action of [truth(),next()]){
    const fields=[field('1','学校名称','甲校'),
      field('2','成绩分位','',{tag:'SELECT',type:'select-one',role:'combobox',required:false,opts:['0-10%','10-20%']}),action];
    const {result,calls}=await simulate(fields,{school:'甲校','label:成绩分位':'1/10','label:资料真实性声明':'是'},
      {decide:action.step?jump:done});
    assert.deepEqual(calls,[]);
    assert.ok(result.browserReview.includes('成绩分位'));
    assert.equal(result.reviewItems.find(item=>item.label==='成绩分位').required,false);
    assert.equal(result.coverage.filled,1);
  }
});
test('a planner cannot use a school or major as a desired position',async()=>{
  for(const action of ['fill','match']){
    const {result,calls}=await simulate([field('1','期望岗位'),field('2','学校名称','甲校')],
      {school:'甲校',major:'数学'},{decide:()=>({action,ref:'1',key:'major'})});
    assert.deepEqual(calls,[]);
    assert.equal(result.coverage.filled,1);
  }
});

test('two identical school and major names keep a fresh verified assignment only with consistent evidence',()=>{
  const profile={'label:教育经历[1].学校':'甲校','label:教育经历[1].专业':'甲专业','label:教育经历[1].学历':'硕士',
    'label:教育经历[2].学校':'甲校','label:教育经历[2].专业':'甲专业','label:教育经历[2].学历':'学士'};
  const plan=experiencePlan(profile);
  const row=(id,name,value)=>field(id,name,value,{record:{scope:'a',position:1,rows:1,heading:'教育经历'}});
  const controls=[row('a','学校','甲校'),row('b','专业','甲专业')];
  const completed=new Map([['a',new Set(['label:教育经历[1].学校'])]]);
  const order=verified=>existingExperienceOrder(controls,plan,profile,verified).get('a').order;
  assert.deepEqual(order(),[null]);
  assert.deepEqual(order(completed),[0]);
  controls.push(row('c','学位','学士'));
  assert.deepEqual(order(completed),[1]);
  controls[2].value='博士';
  assert.deepEqual(order(completed),[null]);
});

test('record date inputs take just the named endpoint, respecting masks and ongoing status',()=>{
  const key='label:教育经历[1].起止时间';
  const profile={[key]:'2022年9月 至 2025年7月'};
  const row={keys:[key],category:'教育经历'};
  for(const [name,placeholder,want] of [['入学时间','YYYY-MM','2022-09'],['毕业日期','YYYY/MM/DD','2025/07/01']]){
    const control=field('1',name,'',{placeholder});
    assert.deepEqual(recordFieldKeys(row,control,profile),[key]);
    assert.equal(inputValue(control,recordValue(control,key,profile[key])),want);
  }
  profile[key]='2022-09 至今';
  const present=field('3','至今','',{type:'checkbox',role:'checkbox'});
  assert.deepEqual(recordFieldKeys(row,field('2','毕业时间'),profile),[]);
  assert.equal(checkPermission(present,row,profile).key,key);
  const end='label:教育经历[1].结束时间';
  row.keys.push(end);profile[end]='2025-07';
  assert.equal(checkPermission(present,row,profile).key,undefined);
  assert.deepEqual(recordFieldKeys(row,field('2','毕业时间'),profile),[]);
});

test('invalid dates never become an apparently valid month or a reversed experience',()=>{
  assert.equal(inputValue({type:'month'},'2023-02-29'),'');
  assert.equal(inputValue({type:'date'},'2024年2月29日'),'2024-02-29');
  assert.equal(inputValue({type:'date'},'2024'),'');
  assert.equal(inputValue({type:'text',name:'入学时间',placeholder:'YYYY/MM'},'2025-04-31'),'');
  assert.equal(splitDateRange('2025-08 至 2025-07'),undefined);
  assert.deepEqual(splitDateRange('2024-02-29 至 2024-02'),{start:'2024-02-29',end:'2024-02'});
  assert.deepEqual(splitDateRange('2024 至 2025年10月'),{start:'2024',end:'2025-10'});
});
test('known certificate variants retain their level, series and scope',()=>{
  assert.ok(sameExam({name:'英语证书'},'CET-6','大学英语六级考试'));
  assert.ok(sameExam({name:'英语证书'},'英语专业八级','TEM 8'));
  assert.ok(!sameExam({name:'英语证书'},'TEM-4','大学英语四级'));
  assert.ok(!sameExam({name:'英语证书'},'CET-4','大学英语六级'));
  assert.ok(!sameExam({name:'证书分数'},'CET-6','大学英语六级'));
});

test('one task-only month answers both date controls, no inferred graduation or overwrite',async()=>{
  const label='预计获取双证时间';
  const pair=()=>['year','month'].map(unit=>field(unit,label+(unit==='year'?'（年）':'（月）'),'',
    {dateSegment:{side:'single',unit,label}}));
  const profile={'label:毕业时间':'2027-07'};
  const first=await simulate(pair(),profile);
  assert.deepEqual(first.result.supplements,[{key:'label:'+label,label:label+'（年月）',type:'month'}]);
  assert.deepEqual(first.result.browserReview,[]);
  assert.equal(first.calls.length,0);
  const [item]=first.result.supplements;
  const supplied={...profile,[item.key]:'2027-09'};
  const second=await simulate(pair(),supplied);
  assert.deepEqual(second.controls.map(c=>c.value),['2027','9']);
  assert.equal(second.result.coverage.filled,2);
  const prior=pair();
  prior[0].value='2026';
  const different=await simulate(prior,supplied);
  assert.equal(different.calls.length,0);
  assert.ok(different.result.reasons.includes('EXISTING_VALUE_REVIEW'));
});

const runPicker=(engine,name,value)=>drivePicker({engine,owner:{name,popup:true},url,value,
  signal:AbortSignal.timeout(12000),progress:()=>{}});
async function virtual(name,value,pages,initial=0){
  let offset=initial,selected='';
  const actions=[];
  const view=()=>selected?{value:selected}:{value:'',tags:[],headings:[],
    items:pages[offset].map(([position,text,disabled])=>({position,role:'option',text,disabled})),
    scroll:{offset:offset*100,end:offset===pages.length-1}};
  const result=await runPicker({readPicker:view,actPicker:(_owner,_url,expected,next)=>{
    assert.equal(expected,JSON.stringify(view()));
    actions.push(next.kind);
    if(next.kind==='scroll')offset=next.top===undefined?offset+1:next.top/100;
    else{
      assert.equal(next.kind,'option');
      selected=view().items[next.index].text;
    }
  }},name,value);
  return {result,actions,selected};
}
test('template ranking stays in its education row and honors explicit interval endpoints',()=>{
  const key='label:教育经历[2].排名';
  const row={category:'教育经历',keys:[key,'label:教育经历[2].年级排名']};
  assert.deepEqual(recordFieldKeys(row,{name:'成绩分位'},{[key]:'1/10'}),[key]);
  assert.deepEqual(recordFieldKeys(row,{name:'专业排名'},{[key]:'1/10'}),[]);
  const match=(value,opts,heading='教育经历 1')=>matchingChoices({tag:'SELECT',heading,name:'排名',opts},value);
  assert.deepEqual(match('1/10',['前 10%','10% < X ≤ 30%']),['前 10%']);
  assert.deepEqual(match('3/10',['10% < 成绩排名 <= 30%','>30%']),['10% < 成绩排名 <= 30%']);
  assert.deepEqual(match('30%',['[10%,30%)','[30%,50%]']),['[30%,50%]']);
  assert.deepEqual(match('1/3',['≤33%','>33%']),['>33%']);
  assert.deepEqual(match('10%',['10%以内','10%-20%']),[]);
  assert.deepEqual(match('1/10',['前10%'],'竞赛获奖 1'),[]);
  assert.deepEqual(match('10/0',['前10%']),[]);
});
test('all virtual pages must establish uniqueness before a grade or degree is selected',async()=>{
  const ranks=[[[0,'1%-10%']],[[1,'10%-30%']],[[2,'30%-50%']]];
  const conflict=await virtual('成绩分位','10/100',ranks);
  assert.equal(conflict.result.issue,'OPTION_AMBIGUOUS');
  assert.equal(conflict.selected,'');
  const late=await virtual('成绩排名','42%',ranks);
  assert.ok(late.result.ok);
  assert.equal(late.selected,'30%-50%');
  const early=await virtual('成绩排名','4%',ranks,1);
  assert.ok(early.result.ok);
  assert.equal(early.selected,'1%-10%');
  const overlap=await virtual('学历','学士',[[[0,'专科'],[1,'本科']],[[1,'本科'],[2,'学士',true]]]);
  assert.equal(overlap.selected,'本科');
  const duplicate=await virtual('学位','研究生',[[[0,'硕士']],[[1,'硕士']]]);
  assert.equal(duplicate.selected,'');
});

test('wait for fresh virtual rows even if the last old row remains visible',async()=>{
  for(const [name,value,label,partial] of [['专业类别','应用数学','应用数学',true],
    ['专业类别','应用数学','应用数学',false],['学历','硕士','研究生',false]]){
    let scrolled=false,reads=0,chosen='';
    const result=await runPicker({
      readPicker:()=>{
        if(chosen)return {value:chosen};
        if(scrolled)reads++;
        const loaded=reads>4;
        return {value:'',tags:[],headings:[],scroll:{offset:scrolled?80:0,height:100,end:scrolled,partial:partial && scrolled && !loaded},
          items:[{text:loaded?label:'其他',role:'option',position:loaded?'2':'1',clipped:!partial && scrolled && !loaded}]};
      },
      actPicker:(_owner,_url,_expected,next)=>{
        if(!scrolled){assert.equal(next.kind,'scroll');scrolled=true;return;}
        assert.equal(next.kind,'option');assert.ok(reads>4);chosen=label;
      },
    },name,value);
    assert.ok(result.ok);
    assert.equal(chosen,label);
  }
});

test('only remounted offscreen options allow a fresh plan before dispatch',async()=>{
  const item=(position,text,clipped=false)=>({position,text,clipped,role:'option'});
  for(const change of ['offscreen','value','visible','position','scroll','duplicate','dispatched']){
    let attempts=0,chosen='';
    const panel={value:'',tags:[],headings:[],scroll:{offset:96,height:80,end:false},
      items:[item('3','上方选项',true),item('4','应用数学'),item('5','计算机科学')]};
    const result=runPicker({
      readPicker:()=>chosen?{value:chosen}:structuredClone(panel),
      actPicker:(_owner,_url,before,next)=>{
        assert.equal(before,JSON.stringify(panel));
        assert.equal(next.kind,'option');
        if(++attempts===1){
          assert.equal(next.index,1);
          panel.items.shift();
          if(change==='value')panel.value='其他';
          if(change==='visible')panel.items[1].text='其他';
          if(change==='position')panel.items[0].position='6';
          if(change==='scroll')panel.scroll.offset++;
          if(change==='duplicate')panel.items.push(item('6','应用数学',true));
          throw Object.assign(Error('STALE_CONTROL'),{pickerRedrawn:change!=='dispatched'});
        }
        assert.equal(next.index,0);
        chosen=panel.items[next.index].text;
      },
    },'专业类别','应用数学');
    if(change==='offscreen'){
      assert.deepEqual(await result,{ok:true});assert.equal(chosen,'应用数学');
    }else{
      await assert.rejects(result,/STALE_CONTROL/u);
      assert.equal(attempts,1);assert.equal(chosen,'');
    }
  }
});

test('do not choose the previous branch while a dependent column is stale',async()=>{
  let opened=false,reads=0,selected='';
  const stale=()=>!opened || reads<5;
  const view=()=>selected?{value:selected}:{value:'',tree:true,tags:[],headings:[],items:[
    {text:'甲省',column:0,role:'treeitem',selected:opened},{text:'同名区',column:1,role:'treeitem'},
    {text:stale()?'旧区':'新区',column:1,role:'treeitem'},
  ]};
  const result=await runPicker({readPicker:()=>{if(opened)reads++;return view();},
    actPicker:(_owner,_url,expected,next)=>{
      assert.equal(expected,JSON.stringify(view()));
      assert.equal(next.kind,'option');
      if(!opened){assert.equal(next.index,0);opened=true;return;}
      assert.ok(!stale());
      assert.equal(next.index,1);selected='甲省 / 同名区';
    }},'地点','甲省 / 同名区');
  assert.ok(result.ok);
});

test('a refreshed child column still belongs to the wrong selected parent',async()=>{
  let clicks=0;
  const result=await runPicker({readPicker:()=>({value:'',tree:true,tags:[],headings:[],items:[
    {text:'甲省',column:0,role:'treeitem'},{text:'乙省',column:0,role:'treeitem',selected:true},
    {text:clicks?'同名区':'旧区',column:1,role:'treeitem'},
  ]}),actPicker:(_owner,_url,_expected,next)=>{
    assert.equal(++clicks,1);
    assert.equal(next.index,0);
  }},'地点','甲省 / 同名区');
  assert.equal(clicks,1);
  assert.deepEqual(result,{ok:false,issue:'PICKER_PATH_REVIEW'});
});
test('options arriving after a model response trigger a new selection before review',async()=>{
  const level=field('level','学历','',{role:'combobox',type:'select-one',tag:'SELECT',opts:['请选择']});
  const {result,calls}=await simulate([level],{degree:'硕士'},{decide:()=>{
    level.opts=['请选择','本科','研究生'];
    return done();
  }});
  assert.deepEqual(calls.map(call=>call.name),['学历']);
  assert.equal(level.value,'研究生');
  assert.equal(result.coverage.filled,1);
});

test('a reused text node cannot acknowledge a write on a different question',async()=>{
  const major=field('reuse','专业');
  const {result,calls}=await simulate([major],{major:'数学'},{after:()=>{major.name='新问题';}});
  assert.equal(calls.length,1);
  assert.equal(result.verified,0);
  assert.ok(result.reasons.includes('VALUE_VERIFICATION_FAILED'));
});

test('a later dependency clears a committed dropdown, triggering one new lookup on its live owner',async()=>{
  const degree=field('level','学历','',{role:'combobox',readOnly:true,popup:true,expanded:'false'});
  const major=field('subject','专业');
  let openings=0,choices=0;
  const engine={
    snapshot:()=>({url,body:'招聘申请',controls:structuredClone([degree,major])}),
    act:(target,action,value)=>{
      if(action==='click'){
        assert.equal(target.id,degree.id);degree.expanded='true';openings++;return;
      }
      assert.equal(target.id,major.id);assert.equal(action,'fill');
      major.value=value;degree.value='';
    },
    readPicker:()=>degree.expanded==='true'?{value:'',tags:[],headings:[],items:[
      {text:'本科',role:'option'},{text:'研究生',role:'option'},
    ]}:{value:degree.value},
    actPicker:(_owner,_url,_expected,next)=>{
      assert.equal(next.index,1);degree.value='研究生';degree.expanded='false';choices++;
    },
  };
  const result=await runAgent({engine,url,profile:{degree:'硕士',major:'测试专业'},emit:()=>{},
    signal:AbortSignal.timeout(13000),decide:done});
  assert.deepEqual([openings,choices],[2,2]);
  assert.equal(degree.value,'研究生');
  assert.equal(result.verified,2);
  assert.equal(result.coverage.filled,2);
  assert.equal(result.status,'review');
});

test('a picker acknowledgement for the wrong record never counts as verified',async()=>{
  const row=field('level','学历','',{role:'combobox',readOnly:true,popup:true,expanded:'false'});
  let clicked=false;
  const engine={
    snapshot:()=>({url,body:'招聘申请',controls:[structuredClone(row)]}),
    act:()=>{row.expanded='true';},
    readPicker:()=>clicked?{value:'研究生'}:{value:'',tags:[],headings:[],items:[{text:'研究生',role:'option'}]},
    actPicker:()=>{clicked=true;row.name='其他问题';row.expanded='false';row.value='研究生';},
  };
  const result=await runAgent({engine,url,profile:{degree:'硕士'},emit:()=>{},
    signal:AbortSignal.timeout(13000),decide:done});
  assert.equal(result.verified,0);
  assert.equal(result.written,0);
  assert.equal(result.status,'needs_review');
});

test('revalidate an existing foreign-language select and radio group on resume without rewriting',async()=>{
  const work=field('a','用工形式','full',{role:'combobox',tag:'SELECT',type:'select-one',
    selectedText:'Full-time',selectedTexts:['Full-time'],opts:['Full-time','Part-time']});
  const radio=(id,name,checked)=>field(id,name,id,{role:'radio',type:'radio',checked,
    choiceGroup:{label:'办公形式',position:1,required:true}});
  const fields=[work,radio('b','Remote',true),radio('c','On-site',false)];
  const profile={'label:用工形式':'全职','label:办公形式':'远程办公'};
  const decide=input=>{
    if(input.task!=='aliases')return done();
    assert.ok(!JSON.stringify(input).includes('全职') && !JSON.stringify(input).includes('远程办公'));
    const aliases={'Full-time':['全职'],'Part-time':['兼职'],Remote:['远程办公'],'On-site':['现场办公']};
    return {aliases:Object.fromEntries(input.options.map(option=>[option,aliases[option]]))};
  };
  const kept=await simulate(fields,profile,{decide});
  assert.deepEqual(kept.calls,[]);
  assert.equal(kept.result.status,'review');
  assert.equal(kept.result.verified,2);
  fields[1].checked=false;fields[2].checked=true;
  const different=await simulate(fields,profile,{decide});
  assert.equal(different.result.coverage.filled,1);
  assert.deepEqual(different.result.browserReview,['办公形式']);
  assert.equal(different.calls.length,0);
});

test('a malformed optional comparison leaves that question alone and continues independent answers',async()=>{
  const fields=()=>[field('a','用工形式','full',{role:'combobox',tag:'SELECT',type:'select-one',
    selectedText:'Full-time',selectedTexts:['Full-time'],opts:['Full-time','Part-time']}),field('b','专业'),truth()];
  const profile={'label:用工形式':'全职',major:'数学','label:资料真实性声明':'是'};
  let requests=0;
  const {result,calls}=await simulate(fields(),profile,{decide:input=>{
    if(input.task!=='aliases')return done();
    requests++;
    throw Error('MODEL_FORMAT');
  }});
  assert.equal(requests,1);
  assert.deepEqual(calls.map(item=>item.name),['专业']);
  assert.ok(result.browserReview.includes('用工形式'));
  assert.equal(result.coverage.filled,1);
  await assert.rejects(simulate(fields(),profile,{decide:()=>{throw Error('MODEL_RATE_LIMIT');}}),/MODEL_RATE_LIMIT/u);
  await assert.rejects(simulate([field('a','专业')],profile,{decide:()=>{throw Error('MODEL_FORMAT');}}),/MODEL_FORMAT/u);
});
test('equivalent keys merge and contradictory sources or unsupported limits block the declaration',async()=>{
  const common={school:'甲校','label:资料真实性声明':'是'};
  const page=target=>[field('school','学校','甲校'),target,truth()];
  const same=await simulate(page(field('major','专业','旧专业')),{...common,major:'数学','label:专业':' 数学 '});
  assert.deepEqual(same.calls.map(call=>call.name),['专业','我确认以上信息真实']);
  for(const [target,facts] of [
    [field('major','专业','历史'),{major:'数学','label:所学专业':'物理'}],
    [field('duration','实习时长（月）','2',{type:'number',role:'spinbutton',max:'3'}),{}],
    [field('position','期望岗位','其他岗位'),{'label:意向岗位':'测试开发'}],
  ]){
    const {result,calls}=await simulate(page(target),{...common,...facts});
    assert.deepEqual(calls,[]);
    assert.equal(result.status,'needs_review');
    assert.ok(result.browserReview.includes(target.name));
    assert.equal(result.coverage.filled,1);
  }
});
