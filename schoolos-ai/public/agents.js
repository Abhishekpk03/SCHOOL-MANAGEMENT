const displayStatus=({status,approval})=>status==='complete'&&approval?.status==='pending'?'Awaiting human approval':({running:'Running',queued:'Queued',failed:'Failed',complete:'Complete'}[status]||status);
export function agentPage(data,selected,esc,pill,headline){
 const title=headline('AGENT OPERATIONS','Agent activity','Follow school events from evidence collection through approval and verification.');
 if(!data)return title+'<section class="panel panel-pad"><p role="status">Loading agent runs…</p></section>';
 if(data.error)return title+'<section class="panel panel-pad"><p role="alert">'+esc(data.error)+'</p></section>';
 const names=Object.fromEntries(data.catalog.map(agent=>[agent.id,agent.name]));
 const name=id=>esc(names[id]||id);
 const run=data.runs.find(item=>item.id===selected)||data.runs[0];
 const recent=data.runs.map(item=>'<button class="agent-run '+(run?.id===item.id?'selected':'')+'" data-agent-run="'+esc(item.id)+'" '+(run?.id===item.id?'aria-current="true"':'')+'><strong>'+esc(format(item.event))+'</strong><small>'+esc(displayStatus(item))+' · '+esc(new Date(item.updated).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}))+'</small></button>').join('');
 const catalog=data.catalog.map(agent=>'<li><strong>'+esc(agent.name)+'</strong><span>'+esc(agent.goal)+'</span><small>'+agent.tools.map(tool=>esc(format(tool))).join(' · ')+'</small></li>').join('');
 const active=data.runs.filter(item=>item.status==='running');
 const stages=run?.trace.map(line=>'<li><div class="agent-trace-title"><strong>'+esc(line.task)+'</strong>'+pill(line.kind==='replan'?'Replan':format(line.kind),line.ok===false?'amber':'')+'</div><p>'+esc(line.summary)+'</p><small>'+name(line.agent)+(line.from?' · From '+name(line.from):'')+(line.tool?' · '+esc(format(line.tool)):'')+(line.mode?' · '+esc(line.mode):'')+'</small></li>').join('');
 const statusLine=run?.approval?'<div class="agent-review"><strong>Approval request</strong><p>'+esc(run.approval.summary)+'</p>'+pill(format(run.approval.status),'amber')+
 (run.draft?'<blockquote>'+esc(run.draft)+'</blockquote>':'')+
 (run.approval.kind==='coverage'?'<button class="btn secondary" data-case="'+esc(run.approval.entity)+'">Open coverage case</button>':
 run.approval.kind==='support'?'<button class="btn secondary" data-page="support">Open student support</button>':
 run.approval.status==='pending'&&run.status==='complete'&&run.draft?'<div class="agent-actions"><button class="btn primary" data-agent-action="approve-communication" data-run-id="'+esc(run.id)+'">Approve demo dispatch</button><button class="btn secondary" data-agent-action="reject-communication" data-run-id="'+esc(run.id)+'">Reject</button></div>':'')+
 (run.decision?'<small>'+esc(run.decision.decision)+'</small>':'')+'</div>':'';
 return title+'<section class="panel agent-summary"><div><strong>'+esc(data.model)+'</strong><small>'+esc(data.source)+' · '+active.length+' running</small>'+active.map(item=>'<small>'+name(item.active||'master')+' · '+esc(item.task)+'</small>').join('')+'</div>'+
 '<div class="agent-actions"><button class="btn secondary" data-agent-action="resource">Review room use</button><button class="btn secondary" data-agent-action="finance">Check finance records</button></div></section>'+
 '<div class="agent-layout"><section class="panel"><div class="panel-head"><h2>Recent runs</h2></div>'+(recent||'<p class="panel-pad">No runs yet. School events will appear here automatically.</p>')+'</section>'+
 '<section class="panel"><div class="panel-head"><div><h2>'+(run?esc(format(run.event)):'Execution details')+'</h2><p>'+(run?esc(run.task):'Select a run to inspect its activity.')+'</p></div>'+(run?pill(displayStatus(run)):'')+'</div>'+
 (run?'<div class="panel-pad">'+(run.selected.length?'<p><strong>Selected agents</strong> · '+run.selected.map(name).join(', ')+'</p>':'')+statusLine+
 (run.error?'<p role="alert">'+esc(run.error)+'</p>'+(run.attempts<3?'<button class="btn secondary" data-agent-action="retry" data-run-id="'+esc(run.id)+'">Retry from checkpoint</button>':''):'')+
 '<ol class="timeline agent-trace">'+(stages||'<li>Waiting for the first step.</li>')+'</ol></div>':'')+'</section></div>'+
 '<section class="panel agent-directory"><div class="panel-head"><h2>Agent responsibilities</h2></div><ul>'+catalog+'</ul></section>';
}
function format(value){return String(value).toLowerCase().replaceAll('_',' ').replace(/^./,initial=>initial.toUpperCase());}
