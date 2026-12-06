const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/../main.js','utf8'),Base=class{};
const context={require:()=>new Proxy({setIcon(){}},{get:(target,key)=>target[key] || Base}),module:{exports:{}},console,setTimeout,clearTimeout,queueMicrotask};
vm.runInNewContext(source+'\nthis.Calendar=MyDayView;this.getEntries=getLrpCalendarTasks;this.weekText=formatLrpWeek;this.weekCode=lrpWeekCode;',context);
class Node {
  constructor(cls='',opts={}){this.cls=cls;this.text=opts.text || '';this.attr=opts.attr || {};this.children=[];this.ownerDocument={defaultView:{getComputedStyle:()=>({display:"block"})}};this.style={setProperty(){}};}
  createEl(_tag,opts={}){const child=new Node(opts.cls || '',opts);child.offsetLeft=this.children.length*200;this.children.push(child);return child;}
  createDiv(opts={}){return this.createEl('div',typeof opts==='string'?{cls:opts}:opts);}
  createSpan(opts){return this.createEl('span',opts);}
  empty(){this.children=[];}
  appendChild(child){
    const current=this.children.indexOf(child);
    if(current>=0)this.children.splice(current,1);
    this.children.push(child);
    return child;
  }
  setAttribute(key,value){this.attr[key]=value;}
  addEventListener(type, listener){this[type]=listener;}
  addClass(cls){this.cls+=' '+cls;}
  appendText(text){this.text+=text;}
  all(){return [this,...this.children.flatMap(child=>child.all())];}
}
const date='2026-11-28';
const tasks={
  p1:[{id:'owner-1',title:'大任务',subtasks:[
    {id:'a',title:'A',completed:true,dueDate:date,priority:'High'},
    {id:'b',title:'B',completed:true,dueDate:date,priority:'Medium'},
    {id:'c',title:'C',completed:false,dueDate:date,priority:'High'}]}],
  p2:[{id:'owner-2',title:'另一个大任务',subtasks:[
    {id:'d',title:'D',completed:true,dueDate:date,priority:'High'},
    {id:'e',title:'E',completed:false,dueDate:date,priority:'Medium'}]}]
};
const plugin={settings:{activeProjectId:'p1',showAllProjects:true,projects:[{id:'p1',name:'项目一'},{id:'p2',name:'项目二'}]},taskStore:{getAllForProject:id=>tasks[id] || []}};
const view=new context.Calendar({},plugin);view.weekAnchor=new Date(2026,10,28);view.monthAnchor=new Date(2026,10,1);
view.restoreScroll=()=>{};view.attachLrpCalendarDropTarget=()=>{};
view.renderWeekCard=(node,item)=>node.createDiv({cls:'test-card',text:item.task.title});
view.monthSelection=date;
const rows=()=>view.getTasksForDate(date);
function rendered(mode){
  const root=new Node();view[mode==='week'?'renderWeekContent':'renderMonthContent'](root,1);
  const cls=mode==='week'?'myday-week-col-count':'lrp-month-star-day';
  const counts=root.all().filter(node=>node.cls.split(' ').includes(cls));
  const cards=root.all().filter(node=>node.cls==='test-card');
  return {counts,cards,root};
}
function hasCount(result,completed,total){
  return result.counts.some(node=>node.attr['aria-label'].includes(`${total}项任务，已完成${completed}个`));
}
assert.equal(view.getDayCompletionSummary(rows()).text,'3/5 项');
for(const mode of ['week','month']){
  const result=rendered(mode);
  assert.ok(hasCount(result,3,5));
  assert.ok(hasCount(result,0,0));
  assert.equal(result.cards.length,5);
}
const month = rendered('month');
const day = month.counts.find(node=>node.attr['aria-label'].startsWith(date));
assert.equal(day.all().filter(node=>node.cls.includes('lrp-month-star-dot') && !node.cls.includes('lrp-month-star-dots')).length,5);
assert.equal(day.all().filter(node=>node.cls.includes('is-done')).length,3);
assert.equal(day.all().filter(node=>node.cls==='test-card').length,0);
assert.ok(month.root.all().some(node=>node.cls==='lrp-month-week-link'));
month.counts.find(node=>node.attr['aria-label'].startsWith('2026-11-29')).onclick();
assert.equal(view.monthSelection,'2026-11-29');
assert.ok(month.root.all().some(node=>node.text==='这天暂无安排'));
view.monthSelection=date;
console.log('PASS: week and month retain accessible counts; month cells render one dot per task and update the selected day panel');
view.currentFilters.showCompleted=false;
for(const mode of ['week','month']){
  const result=rendered(mode);assert.ok(hasCount(result,3,5));assert.equal(result.cards.length,2);
}
console.log('PASS: hiding completed cards retains the true 3/5 daily progress in both views');
view.currentFilters.priority='High';assert.equal(view.getDayCompletionSummary(rows()).text,'2/3 项');
view.currentFilters.priority='All';view.currentFilters.search='A';assert.equal(view.getDayCompletionSummary(rows()).text,'1/1 项');
view.currentFilters.search='';plugin.settings.showAllProjects=false;assert.equal(view.getDayCompletionSummary(rows()).text,'2/3 项');
plugin.settings.showAllProjects=true;console.log('PASS: search, priority and single/all-project scope count the matching day entries');
tasks.p1[0].subtasks.push({id:'abandoned',title:'放弃',completed:true,planningDisposition:'abandoned',dueDate:date});
assert.equal(view.getDayCompletionSummary(rows()).text,'3/6 项');
tasks.p2.push({id:'parent',title:'父任务'},{id:'leaf',title:'独立子任务',parentId:'parent',completed:true,status:'Completed',dueDate:date});
assert.equal(view.getDayCompletionSummary(rows()).text,'4/7 项');
console.log('PASS: abandoned items do not count as completed; independent parentId leaves use the same completion state');
tasks.p1[0].subtasks[2].completed=true;
for(const mode of ['week','month'])assert.ok(hasCount(rendered(mode),5,7));
tasks.p1[0].subtasks[0].completed=false;
for(const mode of ['week','month'])assert.ok(hasCount(rendered(mode),4,7));
console.log('PASS: completion and reopening immediately update both real render paths without modifying task data');

const standalone={id:'standalone',title:'没有子任务的大任务',dueDate:date,completed:false,status:'Not Started'};
tasks.p2.push(standalone);
assert.equal(view.getDayCompletionSummary(rows()).text,'4/8 项');
view.currentFilters.showCompleted=true;
for(const mode of ['week','month']){
  const result=rendered(mode);assert.ok(result.cards.some(node=>node.text===standalone.title));assert.ok(hasCount(result,4,8));
}
standalone.completed=true;standalone.status='Completed';
assert.equal(view.getDayCompletionSummary(rows()).text,'5/8 项');
assert.ok(view.getTasksForDate(date).some(item=>item.task.id===standalone.id));
console.log('PASS: childless root tasks appear in week/month/day maps and contribute to completion counts');
const standaloneStart={id:'start-only',title:'只有开始日期',startDate:date,subtasks:[]};
const family=[standalone,standaloneStart,{id:'no-date',title:'未排日期'},
  {id:'has-undated-child',dueDate:date,subtasks:[{id:'undated'}]},
  {id:'parent',dueDate:date},{id:'child',parentId:'parent',dueDate:date}];
const before=JSON.stringify(family),entries=context.getEntries(family);
assert.deepEqual(Array.from(entries,item=>item.id).sort(),['child','standalone','start-only']);
assert.equal(entries.find(item=>item.id==='start-only').dueDate,date);
assert.equal(entries.find(item=>item.id==='start-only')._lrpRealDueDate,null);
assert.equal(JSON.stringify(family),before);
console.log('PASS: start-only/empty-subtask roots included, undated tasks and all parents excluded, dates remain unchanged');

const navigation=new context.Calendar({},plugin);navigation.viewMode='week';navigation.weekAnchor=new Date(2027,0,11,12);
let renders=0;navigation.render=()=>{renders++;};
function toolbar(){const root=new Node();navigation.renderToolbar(root);return root.all();}
let controls=toolbar();assert.ok(!controls.some(node=>node.cls==='lrp-calendar-viewing-week'));
controls.filter(node=>node.cls==='myday-week-nav-btn')[0].onclick();
controls=toolbar();assert.equal(context.weekText(navigation.weekAnchor),'2027年第1周');
controls.filter(node=>node.cls==='myday-week-nav-btn')[1].onclick();assert.equal(context.weekText(navigation.weekAnchor),'2027年第2周');
navigation.weekAnchor=new Date(2027,0,1,12);assert.equal(context.weekCode(navigation.weekAnchor),'W53');
navigation.savedScrollTop=300;navigation.savedScrollLeft=100;
toolbar().find(node=>node.text==='回到本周').onclick();
assert.equal(context.weekText(navigation.weekAnchor),context.weekText(new Date()));
assert.equal(navigation.savedScrollTop,null);assert.equal(navigation.savedScrollLeft,null);assert.equal(renders,3);
navigation.viewMode='month';assert.ok(!toolbar().some(node=>node.cls==='lrp-calendar-viewing-week'));
console.log('PASS: trimmed toolbar and previous/next week, ISO cross-year week, return-to-current-week button and month mode isolation');


const weekView=new context.Calendar({},plugin);
weekView.weekAnchor=new Date(2027,0,4,12);
weekView.attachLrpCalendarDropTarget=()=>{};
weekView.renderWeekCard=()=>{};
let rendersWeek=0;
let strip;
weekView.render=()=>{
  const root=new Node();
  weekView.renderWeekContent(root,++rendersWeek);
  strip=root.all().find(node=>node.cls.includes('lrp-week-strip-scroll'));
  return strip;
};
weekView.render();
assert.equal(strip.scrollLeft,2800);
assert.equal(strip.children[0].children[14].attr['data-date'],'2027-01-04');
strip.scrollLeft=4273;
strip.onscroll();
assert.equal(context.weekText(weekView.weekAnchor),'2027年第2周');
weekView.savedScrollLeft=4273;
weekView.savedScrollTop=54;
weekView.render();
assert.equal(strip.children[0].children[14].attr['data-date'],'2027-01-04');
assert.equal(strip.scrollLeft,4273);
assert.equal(strip.scrollTop,54);
weekView.focusCurrentWeek();
assert.equal(context.weekText(weekView.weekAnchor),context.weekText(new Date()));
assert.equal(strip.scrollLeft,2800);
assert.equal(strip.scrollTop,0);
weekView.viewMode='month';
const previousRenders=rendersWeek;
weekView.focusCurrentWeek();
assert.equal(rendersWeek,previousRenders);
clearTimeout(weekView.weekStripTimer);
let blur;
const input={matches:()=>true,addEventListener:(type,listener)=>{assert.equal(type,'blur');blur=listener;}};
weekView.viewMode='week';
weekView.containerEl={ownerDocument:{activeElement:input},contains:element=>element===input,querySelector:()=>null};
weekView.refreshCalendarData();
weekView.refreshCalendarData();
assert.equal(rendersWeek,previousRenders);
weekView.containerEl.ownerDocument.activeElement=null;
blur();
queueMicrotask(()=>{
  assert.equal(rendersWeek,previousRenders+1);
  console.log('PASS: calendar refresh preserves the strip dates, scroll position and editing focus; re-entry returns to the current week');
});
