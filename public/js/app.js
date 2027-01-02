'use strict'

const $ = (id) => document.getElementById(id)
const key = 'assistente-ia-v1'
const modes = {
  estudos: {name:'Estudos', context:'Estudo de Front-end', skills:['Programação','IA','Nutrição','Automações'], tagline:'Foco, compreensão e aprendizado contínuo.', quick:['Me explica','Planejar sessão']},
  projetos: {name:'Projetos', context:'Conteúdo Digital', skills:['Conteúdo','Automações','Programação','IA'], tagline:'Da primeira ideia à entrega do projeto.', quick:['Planejar entrega','Próximo passo']},
}
const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`
const dateKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
const dateOf = (day) => new Date(`${day}T12:00:00`)
const dateLabel = (day) => new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'short'}).format(dateOf(day))
const mins = (value) => Number(value.slice(0,2))*60+Number(value.slice(3))
const clockText = (minutes) => `${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`
const selectedDay = () => dateKey()
function seed() {
  const day = selectedDay()
  const contexts = [
    {id:'front',mode:'estudos',name:modes.estudos.context,tasks:['Revisar HTML e CSS','Estudar JavaScript (DOM e eventos)','Construir um componente na prática','Revisar e organizar anotações'].map((text,i)=>({id:uid(),text,done:i===0}))},
    {id:'conteudo',mode:'projetos',name:modes.projetos.context,tasks:['Definir tema do Reels','Escrever o roteiro','Preparar o material','Gravar e editar o Reels'].map((text,i)=>({id:uid(),text,done:i===0}))},
  ]
  const events = [
    ['front','09:00','10:00','Estudar JavaScript','Eventos, funções e interação com o DOM.'],
    ['front','11:00','11:45','Revisar anotações','Consolidar o que aprendeu nesta semana.'],
    ['conteudo','14:00','15:00','Revisar roteiro','Ajustar narrativa e tempo de gravação.'],
    ['front','16:00','17:00','Praticar no Front-end','Aplicar os conceitos em um mini projeto.'],
    ['conteudo','17:00','18:00','Preparar publicação','Separar os materiais para o próximo Reels.'],
  ].map(([context,start,end,title,description],i)=>({id:`example-${i}`,context,start,end,title,description,day,items:[]}))
  return {mode:'estudos',contexts,events,active:{estudos:'front',projetos:'conteudo'},chats:{},alerts:[]}
}
function load(){
  try {
    const stored = JSON.parse(localStorage.getItem(key))
    if(stored?.contexts && stored.events && stored.chats && stored.alerts) return stored
  } catch {}
  return seed()
}
let state=load()
let day=selectedDay()
let toastTimer
const busy = new Set()
const skills = {}
const current = () => state.contexts.find(c=>c.id===state.active[state.mode])
const byContext = (id) => state.contexts.find(c=>c.id===id)
const modeOf = (e) => byContext(e.context)?.mode || 'estudos'
let accountSave = null
const save = () => {
  if(accountSave) { accountSave(JSON.stringify(state)); return }
  try { localStorage.setItem(key,JSON.stringify(state)) }
  catch { toast('O navegador não permitiu salvar os dados locais.') }
}
const update = () => { checkAgendaReminders(); save(); render() }
function node(tag, cls, value) {
  const el = document.createElement(tag)
  if(cls) el.className=cls
  if(value!==undefined) el.textContent=value
  return el
}
function button(label, cls, action, title){
  const el=node('button',cls,label)
  el.type='button'
  if(title) el.setAttribute('aria-label',title)
  el.addEventListener('click',action)
  return el
}
function toast(message){
  clearTimeout(toastTimer)
  $('toast').textContent=message
  toastTimer=setTimeout(()=>$('toast').textContent='',3500)
}
const calendarDays = new Map()
const exampleEvents = seed().events
function isOriginalExample(e) {
  const original = exampleEvents.find(item => item.id === e.id)
  return original && ['title','description','context','start','end'].every(k=>original[k]===e[k]) && !e.items?.length
}
const eventsFor=(d)=>{
  const local=state.events.filter(e=>e.day===d && !(accountSave && isOriginalExample(e)))
  const syncedIds=new Set(local.map(e=>e.googleEventId).filter(Boolean).map(id=>'google:'+id))
  const google=(calendarDays.get(d)||[]).filter(e=>!syncedIds.has(e.id))
  return [...local, ...google].sort((a,b)=>a.start.localeCompare(b.start))
}
function render(){
  const mode = modes[state.mode]
  const context = current()
  document.documentElement.dataset.mode=state.mode
  for(const tab of document.querySelectorAll('button[data-mode]')){
    tab.setAttribute('aria-pressed',String(tab.dataset.mode===state.mode))
  }
  $('tagline').textContent=mode.tagline
  $('skills').replaceChildren(...mode.skills.map(name=>{
    const el=button(name,'',()=>{
      skills[state.mode]=skills[state.mode]===name?'':name
      render()
    })
    el.setAttribute('aria-pressed',String(skills[state.mode]===name))
    return el
  }))
  $('date').value=day
  $('date-label').textContent=`${day===selectedDay()?'Hoje, ':''}${dateLabel(day)}`
  renderAgenda()
  $('context').replaceChildren(...state.contexts.filter(c=>c.mode===state.mode).map(c=>new Option(c.name,c.id,false,c.id===context.id)))
  renderTasks(context)
  renderChat(context,mode)
  renderTimeline()
  renderAlerts()
}
function renderAgenda(){
  window.refreshCalendarDay?.(day)
  const items=eventsFor(day).filter(e=>e.google || modeOf(e)===state.mode)
  $('events').replaceChildren(...items.map(e=>{
    const row=node('div','event')
    const open=button('','event-open',()=>openAgendaEvent(e),`Abrir ${e.title}`)
    const text=node('span')
    const tag = e.google ? 'Google Agenda' : `${modes[modeOf(e)].name}${e.googleEventId ? ' · Google Agenda' : ''}`
    text.append(node('strong','',e.title),node('small','',`${tag}${e.description?` · ${e.description}`:''}`))
    open.append(node('time','',e.allDay?'Dia inteiro':e.start),text)
    row.append(open)
    return row
  }))
  if(!items.length) $('events').append(node('p','empty','Nenhuma atividade neste dia.'))
}
function renderTasks(context){
  $('tasks').replaceChildren(...context.tasks.map(task=>{
    const row=node('div','task')
    const check=node('input')
    check.type='checkbox'; check.id=`task-${task.id}`; check.checked=task.done
    check.addEventListener('change',()=>{task.done=check.checked;save();renderProgress(context);renderAlerts()})
    const label=node('label','',task.text)
    label.htmlFor=check.id
    row.append(check,label,button('⋯','icon',()=>editTask(context,task),`Editar ${task.text}`))
    return row
  }))
  if(!context.tasks.length) $('tasks').append(node('p','empty','Adicione o primeiro item do checklist.'))
  renderProgress(context)
}
function renderProgress(context){
  const done=context.tasks.filter(t=>t.done).length
  const total=context.tasks.length
  const percent=total?Math.round(done/total*100):0
  $('count').textContent=`${done}/${total}`
  $('percentage').textContent=`${percent}%`
  $('progress').value=percent
  $('progress').setAttribute('aria-label','Progresso do checklist')
}
function renderTimeline(){
  const track=$('timeline')
  const rows=eventsFor(day)
  const lanes=[]
  track.replaceChildren()
  for(let hour=0;hour<=24;hour+=3){
    const tick=node('span','tick',`${String(hour).padStart(2,'0')}h`)
    tick.style.left=`${hour/24*100}%`
    track.append(tick)
  }
  for(const e of rows){
    const start=mins(e.start),end=mins(e.end)
    const lane=lanes.findIndex(available=>available<=start)
    const row=lane<0?lanes.length:lane
    lanes[row]=end
    const item=button(e.title,`block ${modeOf(e)==='estudos'?'study':'project'}`,()=>openAgendaEvent(e),`${e.google?'Google Agenda':modes[modeOf(e)].name} · ${e.title} · ${e.start}–${e.end}`)
    item.title=`${e.start}–${e.end} · ${e.title}`
    item.style.left=`${start/1440*100}%`
    item.style.width=`${(end-start)/1440*100}%`
    item.style.top=`${24+row*25}px`
    track.append(item)
  }
  track.style.height=`${27+Math.max(1,lanes.length)*25}px`
  renderClock()
}
function renderClock(){
  const now=new Date()
  const minutes=now.getHours()*60+now.getMinutes()
  $('clock').textContent=`${dateLabel(day)} · ${clockText(minutes)}`
  $('timeline').querySelector('.now')?.remove()
  if(day!==dateKey(now)) return
  const mark=node('span','now')
  mark.style.left=`${minutes/1440*100}%`
  mark.setAttribute('aria-label',`Agora, ${clockText(minutes)}`)
  $('timeline').append(mark)
}
function field(label,name,type,value='',required=true){
  const wrap=node('label','',label)
  const control=node(type==='textarea'?'textarea':'input')
  if(type!=='textarea') control.type=type
  control.name=name
  control.value=value
  control.required=required
  if(type==='text'||type==='textarea') control.maxLength=type==='text'?100:320
  wrap.append(control)
  return wrap
}
function selectField(label,name,entries,value){
  const wrap=node('label','',label)
  const select=node('select')
  select.name=name
  for(const option of entries) select.add(new Option(option.label,option.value,false,option.value===value))
  wrap.append(select)
  return wrap
}
function modal(title, fields, submit, remove, label='Salvar'){
  const dialog=$('editor')
  const heading=node('h2','',title)
  const form=node('form')
  const error=node('p','error')
  error.setAttribute('role','alert')
  const actions=node('div','actions')
  const send=node('button','action primary',label)
  send.type='submit'
  actions.append(send,button('Cancelar','action',()=>dialog.close()))
  if(remove) {
    const del=button('Excluir','action danger',()=>{
      if(del.dataset.confirm==='true'){ dialog.close();remove();return }
      del.dataset.confirm='true'
      del.textContent='Confirmar exclusão'
      error.textContent='Confirme para excluir este registro.'
    })
    actions.append(del)
  }
  form.append(...fields,error,actions)
  form.addEventListener('submit',event=>{
    event.preventDefault()
    const warning=submit(new FormData(form))
    if(warning) error.textContent=warning
    else dialog.close()
  })
  dialog.replaceChildren(heading,form)
  if(!dialog.open) dialog.showModal()
}
const value=(form,k)=>String(form.get(k)||'').trim()
function openAgendaEvent(event) {
  if (!event.google) return editEvent(event)
  const dialog=$('editor')
  const close=button('Fechar','action',()=>dialog.close())
  const calLabel = event.description ? `Google Agenda · ${event.description}` : 'Google Agenda · Calendário principal'
  dialog.replaceChildren(node('h2','',event.title),node('p','',event.allDay?'Dia inteiro':event.start+' – '+event.end),node('p','',calLabel),close)
  dialog.showModal()
}
function editEvent(existing, proposal, confirmProposal){
  const event=existing||proposal||{context:current().id,day,start:'09:00',end:'10:00',title:'',description:'',items:[]}
  const contexts=state.contexts.map(c=>({value:c.id,label:`${modes[c.mode].name} · ${c.name}`}))
  const contextField=selectField('Modo e contexto','context',contexts,event.context)
  const row=node('div','form-row')
  row.append(field('Início','start','time',event.start),field('Fim','end','time',event.end))
  const items=node('fieldset')
  items.append(node('legend','','Itens previstos para o bloco'))
  function showItems(){
    items.replaceChildren(node('legend','','Itens previstos para o bloco'))
    const ctx=byContext(contextField.querySelector('select').value)
    for(const task of ctx.tasks){
      const label=node('label','event-item')
      const box=node('input')
      box.type='checkbox';box.name='items';box.value=task.id;box.checked=event.items.includes(task.id)
      label.append(box,node('span','',task.text))
      items.append(label)
    }
    if(!ctx.tasks.length) items.append(node('small','','Este contexto ainda não tem itens.'))
  }
  contextField.addEventListener('change',showItems)
  showItems()
  let syncGoogleField = null
  if(window.isCalendarConnected?.() && !existing?.googleEventId){
    const wrap=node('label','event-item')
    const box=node('input')
    box.type='checkbox'; box.name='syncGoogle'; box.value='1'; box.checked=!existing
    wrap.append(box, node('span','','Enviar também para o Google Agenda'))
    syncGoogleField = wrap
  }
  let acknowledged=''
  modal(existing?'Editar atividade':proposal?'Confirmar atividade':'Nova atividade',[
    field('Atividade','title','text',event.title),contextField,
    field('Data','day','date',event.day),row,
    field('Descrição','description','textarea',event.description,false),items,
    ...(syncGoogleField ? [syncGoogleField] : []),
  ],form=>{
    const record={id:existing?.id||uid(),context:value(form,'context'),day:value(form,'day'),start:value(form,'start'),end:value(form,'end'),title:value(form,'title'),description:value(form,'description'),items:form.getAll('items'),...(existing?.googleEventId?{googleEventId:existing.googleEventId}:{})}
    if(!record.title) return 'Informe o título da atividade.'
    if(record.end<=record.start) return 'O horário de fim precisa ser depois do início.'
    const clash=eventsFor(record.day).find(e=>e.id!==existing?.id&&e.start<record.end&&e.end>record.start)
    const slot=`${record.day}/${record.start}/${record.end}`
    if(clash&&acknowledged!==slot){
      acknowledged=slot
      const free=findSlot(record.day,record.start,mins(record.end)-mins(record.start),existing?.id)
      return `Conflito com ${clash.title} (${clash.start}–${clash.end}). ${free?`Outra opção: ${free.start}–${free.end}. `:''}Salve de novo para confirmar a sobreposição.`
    }
    const target = existing ? Object.assign(existing, record) : (state.events.push(record), record)
    const mode=modeOf(target)
    day=target.day
    state.mode=mode
    state.active[mode]=target.context
    confirmProposal?.(target)
    update()
    const shouldSync = form.get('syncGoogle') === '1'
    if(shouldSync && window.createGoogleCalendarEvent){
      toast('Salvando no Google Agenda…')
      void window.createGoogleCalendarEvent(target).then(res => {
        if(res?.ok){
          target.googleEventId = res.id
          update()
          toast('Atividade salva e enviada ao Google Agenda!')
        } else {
          toast(`Salva no app, mas o Google Agenda recusou: ${res?.message || 'reconecte a agenda.'}`)
        }
      })
    } else if(existing && target.googleEventId && window.isCalendarConnected?.() && window.updateGoogleCalendarEvent){
      toast('Atualizando no Google Agenda…')
      void window.updateGoogleCalendarEvent(target).then(res => {
        toast(res?.ok ? 'Atividade atualizada no app e no Google Agenda!' : 'Atualizada no app, mas não foi possível atualizar no Google Agenda.')
      })
    } else {
      toast(existing?'Atividade atualizada.':'Atividade adicionada.')
    }
  },existing?()=>{
    const deletedGoogleId = existing.googleEventId
    const deletedDay = existing.day
    state.events=state.events.filter(e=>e.id!==existing.id)
    update()
    if(deletedGoogleId && window.isCalendarConnected?.() && window.deleteGoogleCalendarEvent){
      void window.deleteGoogleCalendarEvent(deletedGoogleId, deletedDay).then(res => {
        toast(res?.ok ? 'Atividade excluída do app e do Google Agenda.' : 'Excluída do app, mas não foi possível remover do Google Agenda.')
      })
    } else {
      toast('Atividade excluída.')
    }
  }:null,proposal?'Confirmar atividade':'Salvar')
}
function editTask(context,task){
  modal(task?'Editar item':'Novo item',[field('Item do checklist','text','text',task?.text)],form=>{
    const text=value(form,'text')
    if(!text) return 'Informe o texto do item.'
    if(task) task.text=text
    else context.tasks.push({id:uid(),text,done:false})
    update()
  },task?()=>{
    context.tasks=context.tasks.filter(item=>item.id!==task.id)
    for(const e of state.events.filter(e=>e.context===context.id)) e.items=e.items.filter(id=>id!==task.id)
    update()
    toast('Item excluído.')
  }:null)
}
function addContext(){
  const label=state.mode==='estudos'?'Novo assunto de estudo':'Novo projeto'
  modal(label,[field('Nome','name','text')],form=>{
    const name=value(form,'name')
    if(!name) return 'Informe um nome.'
    const context={id:uid(),mode:state.mode,name,tasks:[]}
    state.contexts.push(context)
    state.active[context.mode]=context.id
    update()
  })
}
function chatFor(context){
  const greet = window.currentUserName ? `Olá, ${window.currentUserName}!` : 'Olá!'
  return state.chats[context.id] ||= [{
    role:'agent',
    text:context.mode==='estudos'
      ? `${greet} Qual é o próximo passo?\nPosso te ajudar a planejar uma sessão e reservar um horário na agenda.`
      : `${greet} Vamos avançar no seu projeto?\nPosso te ajudar a organizar os próximos passos e reservar um horário para executar.`,
  }]
}
function renderChat(context, mode){
  $('chat-context').textContent=`${context.mode==='estudos'?'Estudo':'Projeto'} · ${context.name}${skills[context.mode]?` · ${skills[context.mode]}`:''}`
  if(!$('chat-form')?.classList.contains('recording')){
    $('message').placeholder=context.mode==='estudos'?'O que vamos aprender hoje?':'Como posso ajudar no seu projeto?'
  }
  $('quick').replaceChildren(...[...mode.quick,'Comandos'].map(text=>button(text,'',()=>send(text))))
  document.querySelector('.hero').classList.toggle('speaking', busy.has(context.id) || Boolean(window.isAssistantSpeaking?.()))
  const feed=$('messages')
  feed.replaceChildren(...chatFor(context).map(message=>{
    const entry=node('article',`message ${message.role}`)
    const bubble=node('div',`bubble${message.role==='agent'?' md':''}${message.streaming?' streaming':''}`)
    if(message.role==='agent' && window.renderMarkdown){
      bubble.replaceChildren(window.renderMarkdown(message.text || (message.streaming ? '…' : '')))
    } else {
      bubble.textContent=message.text
    }
    entry.append(node('small','',message.role==='user'?'Você':'Assistente IA'),bubble)
    if(message.deletion && !message.applied){
      const {kind,id,label}=message.deletion
      const actions=node('div','actions')
      actions.append(button('Confirmar exclusão','action danger',()=>{
        const target=kind==='task'?context.tasks.find(t=>t.id===id):state.events.find(e=>e.id===id&&e.context===context.id)
        if(target && (target.text??target.title)===label){
          if(kind==='task'){
            context.tasks=context.tasks.filter(t=>t.id!==id)
            for(const e of state.events.filter(e=>e.context===context.id)) e.items=e.items.filter(item=>item!==id)
          }else state.events=state.events.filter(e=>e.id!==id)
          message.text='Exclusão concluída: '+label
        }else message.text='O registro mudou. Confira o painel antes de pedir a exclusão novamente.'
        message.applied=true;update()
      }),button('Cancelar','action',()=>{message.applied=true;message.text='Exclusão cancelada.';update()}))
      entry.append(actions)
    }
    if(message.actions?.length){
      const box=node('div','ai-actions')
      const pendingQuick=message.actions.filter(a=>!a.status && a.type!=='criar_atividade')
      if(pendingQuick.length>=2){
        const bar=node('div','actions')
        bar.append(button(`Aplicar tudo (${pendingQuick.length})`,'action primary',()=>{
          let ok=0
          for(const act of pendingQuick){
            if(applyAiAction(context,act,true)) ok++
          }
          update()
          if(ok) toast(`${ok} ações aplicadas.`)
        }))
        box.append(bar)
      }
      for(const act of message.actions){
        const card=node('div',`ai-card${act.status?' done':''}`)
        card.append(node('span','',describeAiAction(act)))
        const btns=node('div','ai-card-btns')
        if(act.status==='applied'){
          btns.append(node('small','','✓ Aplicada'))
        } else if(act.status==='dismissed'){
          btns.append(node('small','','Descartada'))
        } else if(act.type==='criar_atividade'){
          btns.append(
            button('Revisar e confirmar','action primary',()=>editEvent(null,{
              context:act.context||context.id,day:act.day,start:act.start,end:act.end,
              title:act.title,description:act.description||'',items:act.items||[],
            },record=>{
              act.status='applied'
              chatFor(context).push({role:'agent',text:`Atividade reservada para ${dateLabel(record.day)}, das ${record.start} às ${record.end}.`})
            })),
            button('×','icon',()=>{act.status='dismissed';update()},'Descartar ação'),
          )
        } else {
          btns.append(
            button('Aplicar','action primary',()=>{if(applyAiAction(context,act,false)) update()}),
            button('×','icon',()=>{act.status='dismissed';update()},'Descartar ação'),
          )
        }
        card.append(btns)
        box.append(card)
      }
      entry.append(box)
    } else if(message.proposal&&!message.applied){
      const actions=node('div','actions')
      actions.append(button('Revisar e confirmar','action primary',()=>editEvent(null,message.proposal,record=>{
        message.applied=true
        chatFor(context).push({role:'agent',text:`Atividade reservada para ${dateLabel(record.day)}, das ${record.start} às ${record.end}.`})
      })))
      entry.append(actions)
    }
    return entry
  }))
  if(busy.has(context.id) && !chatFor(context).some(m=>m.streaming)) feed.append(node('p','empty','Preparando resposta…'))
  feed.scrollTop=feed.scrollHeight
}
function findSlot(date,start,duration,exclude){
  const rows=eventsFor(date).filter(e=>e.id!==exclude)
  let minute=mins(start)
  for(const e of rows){
    if(minute+duration<=mins(e.start)) break
    if(minute<mins(e.end)) minute=mins(e.end)
  }
  if(minute+duration>=1440) return null
  return {start:clockText(minute),end:clockText(minute+duration)}
}
function localCommand(text, context, selectedDate) {
  const reply = text => ({role:'agent',text})
  const help = 'Experimente:\n• Marca revisão amanhã às 19h por 45 minutos\n• Move revisão para as 20h\n• Excluir atividade revisão\n• Adicionar item escrever roteiro\n• Renomear item escrever roteiro para revisar roteiro\n• Concluir item revisar roteiro\n• Excluir item revisar roteiro'
  const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
  const clean = s => s.trim().replace(/^["“](.*)["”]$/, '$1').trim()
  const input = text.trim().replace(/[.!]$/, '')
  if (/^(ajuda|comandos|o que posso pedir)\??$/i.test(input)) return reply(help)
  const items = context.tasks
  const events = state.events.filter(e=>e.context===context.id && !(accountSave && isOriginalExample(e)))
  function lookup(list, name, field) {
    const matches = list.filter(row=>norm(row[field])===norm(clean(name)))
    if(matches.length===1) return matches[0]
    return reply(matches.length ? 'Há vários registros com esse nome. Abra o registro desejado no painel para editá-lo.' : `Não encontrei “${clean(name)}” neste contexto. Confira o nome no painel.`)
  }
  const item = input.match(/^(adicion(?:a|ar|e)|cri(?:a|ar|e)|conclu(?:i|ir|a)|reabr(?:e|ir|a)|renome(?:ia|ar|ie)|exclu(?:i|ir|a)|remov(?:e|er|a))\s+(?:o\s+|um\s+)?item\s+(.+)$/i)
  if(item){
    const verb=norm(item[1])
    let title=clean(item[2])
    if(/^(adicion|cri)/.test(verb)){
      if(!title || title.length>100) return reply('Use um nome entre 1 e 100 caracteres.')
      if(items.some(t=>norm(t.text)===norm(title))) return reply('Esse item já está no checklist.')
      items.push({id:uid(),text:title,done:false})
      return reply(`Adicionei “${title}” ao checklist de ${context.name}.`)
    }
    let newTitle
    if(verb.startsWith('renome')){
      const names=title.match(/^(.+?)\s+para\s+(.+)$/i)
      if(!names) return reply('Use “renomear item nome atual para novo nome”.')
      title=names[1];newTitle=clean(names[2])
      if(!newTitle || newTitle.length>100) return reply('Use um novo nome entre 1 e 100 caracteres.')
    }
    const task=lookup(items,title,'text')
    if(task.role) return task
    if(/^(exclu|remov)/.test(verb)) return deletion('task',task.id,task.text)
    if(newTitle){task.text=newTitle;return reply(`Item renomeado para “${newTitle}”.`)}
    task.done=verb.startsWith('conclu')
    return reply(`${task.done?'Concluí':'Reabri'} “${task.text}”.`)
  }
  function deletion(kind,id,label){
    return {...reply(`Excluir “${label}” de ${context.name}?`),deletion:{kind,id,label}}
  }
  const remove=input.match(/^(?:exclu(?:ir|i|a)|remov(?:er|e|a))\s+(?:a\s+)?(?:atividade|sessão|compromisso)\s+(.+)$/i)
  if(remove){
    const event=lookup(events,remove[1],'title')
    return event.role ? event : deletion('event',event.id,event.title)
  }
  const schedule=input.match(/^(marca(?:r)?|marque|agend(?:a|ar|e)|reserv(?:a|ar|e)|mov(?:e|er|a)|reagend(?:a|ar|e))\s+(.+)$/i)
  if(!schedule) return null
  const move=/^(mov|reagend)/i.test(schedule[1])
  const details=schedule[2].match(/^(.+?)\s+(?:para\s+)?(?:(hoje|amanhã|amanha)\s+)?(?:[aà]s?\s+)?(\d{1,2})(?:h([0-5]\d)?|:([0-5]\d))?(?:\s+por\s+(\d+)\s*(minutos?|min|horas?|h))?$/i)
  if(!details) return reply('Informe o nome e o horário. Exemplo: “marca revisão amanhã às 19h por 45 minutos”.')
  const title=clean(details[1])
  if(!title || title.length>100 || Number(details[3])>23) return reply('Confira o título e use um horário entre 00h e 23h59.')
  const previous=move?lookup(events,title,'title'):null
  if(previous?.role) return previous
  let date=previous?.day||selectedDate
  if(details[2]){
    const target=new Date()
    if(norm(details[2])==='amanha') target.setDate(target.getDate()+1)
    date=dateKey(target)
  }
  const start=Number(details[3])*60+Number(details[4]||details[5]||0)
  const duration=details[6]?Number(details[6])*(details[7].startsWith('h')?60:1):previous?mins(previous.end)-mins(previous.start):60
  if(duration<=0 || start+duration>=1440) return reply('Escolha um bloco com duração positiva que termine antes da meia-noite.')
  const end=start+duration
  const clash=eventsFor(date).find(e=>e.id!==previous?.id&&mins(e.start)<end&&mins(e.end)>start)
  if(clash){
    const free=findSlot(date,clockText(start),duration,previous?.id)
    return reply(`Conflito com ${modes[modeOf(clash)].name}, das ${clash.start} às ${clash.end}. ${free?`Há espaço das ${free.start} às ${free.end}. Repita o pedido com o novo horário.`:'Escolha outro dia ou horário.'}`)
  }
  const record=previous||{id:uid(),context:context.id,title,description:'',items:[]}
  Object.assign(record,{day:date,start:clockText(start),end:clockText(end)})
  if(!previous) state.events.push(record)
  if(current()?.id===context.id && day===selectedDate) day=date
  if(window.isCalendarConnected?.()){
    if(!previous && window.createGoogleCalendarEvent){
      void window.createGoogleCalendarEvent(record).then(res => {
        if(res?.ok){ record.googleEventId = res.id; update(); toast('Também salvo no Google Agenda!') }
        else toast(`Salvo no app, mas o Google Agenda recusou: ${res?.message || 'reconecte a agenda.'}`)
      })
    } else if(previous?.googleEventId && window.updateGoogleCalendarEvent){
      void window.updateGoogleCalendarEvent(record).then(res => {
        if(res?.ok) toast('Horário atualizado no Google Agenda!')
      })
    }
  }
  return reply(`${move?'Reagendei':'Marquei'} “${record.title}” para ${dateLabel(date)}, das ${record.start} às ${record.end}.${window.isCalendarConnected?.()?' (sincronizando com Google Agenda)':''}`)
}
function demoResponse(text,context,askedDay){
  const normalized=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  if(/planej|marc|agend|reserv|sessao/.test(normalized)){
    const now=new Date()
    const askTime=normalized.match(/\b([01]?\d|2[0-3])(?:h([0-5]\d)?|:([0-5]\d))\b/)
    let date=askedDay
    if(/\bamanha\b/.test(normalized)) { now.setDate(now.getDate()+1);date=dateKey(now) }
    else if(/\bhoje\b/.test(normalized)) date=selectedDay()
    let minute=540
    if(askTime) minute=Number(askTime[1])*60+Number(askTime[2]||askTime[3]||0)
    else if(date===selectedDay()) minute=Math.max(minute,Math.ceil((now.getHours()*60+now.getMinutes()+1)/30)*30)
    const limit=Math.min(minute,1439)
    let slot=findSlot(date,clockText(limit),60)
    if(!slot){
      const next=dateOf(date);next.setDate(next.getDate()+1);date=dateKey(next)
      slot=findSlot(date,'09:00',60)
    }
    if(!slot) return {role:'agent',text:'Os horários consultados estão cheios. Use “Nova atividade” para escolher outra data.'}
    const title=context.mode==='estudos'?`Sessão · ${context.name}`:`Desenvolver · ${context.name}`
    const items=context.tasks.filter(t=>!t.done).slice(0,2)
    const proposal={context:context.id,day:date,...slot,title:title.slice(0,100),description:items.map(t=>t.text).join(' · '),items:items.map(t=>t.id)}
    return {role:'agent',text:`Encontrei uma hora livre em ${dateLabel(date)}, das ${slot.start} às ${slot.end}.${items.length?`\nSugestão de foco: ${items.map(t=>t.text).join(' e ')}.`:''}\nRevise a proposta para adicionar o bloco à agenda.`,proposal}
  }
  const next=context.tasks.find(t=>!t.done)
  if(/explica/.test(normalized)) return {role:'agent',text:`Podemos trabalhar em “${next?.text||context.name}”. Comece por um exemplo pequeno, explique com suas palavras o que aconteceu e tente repetir sem consultar o exemplo.\nPara reservar tempo, escolha “Planejar sessão”.`}
  return {role:'agent',text:next?`O próximo item do checklist é “${next.text}”. Você pode concluí-lo no painel ou me pedir para planejar um bloco na agenda.`:'Seu checklist está em dia. Você pode adicionar um item ou me pedir para planejar um bloco.'}
}
window.authHeaders = async function authHeaders(){
  const token = await window.getAuthToken?.()
  return token ? {Authorization: 'Bearer ' + token} : {}
}
async function checkAiHealth(){
  const badge = $('ai-badge')
  if(!badge) return
  try {
    const res = await fetch('/api/health')
    if(!res.ok) throw new Error('offline')
    const data = await res.json()
    const hasUser = Boolean(await window.getAuthToken?.())
    if(!data.credentials){
      badge.textContent = 'IA sem chave'
    } else if(data.auth_required && !hasUser){
      badge.textContent = 'Entrar p/ IA'
    } else {
      badge.textContent = 'Gemini · LangChain'
    }
    badge.title = `${data.provider} · ${data.model}${data.auth_required ? ' · protegido por login' : ''}`
  } catch {
    badge.textContent = 'Modo local'
    badge.title = 'Backend FastAPI indisponível; usando comandos locais.'
  }
}
window.checkAiHealth = checkAiHealth
function describeAiAction(act){
  if(act.type==='criar_atividade') return `▦ Criar: ${act.title} (${dateLabel(act.day)} · ${act.start}–${act.end})`
  if(act.type==='reagendar_atividade') return `↻ Reagendar: ${act.title||'Atividade'} → ${dateLabel(act.day)} · ${act.start}–${act.end}`
  if(act.type==='adicionar_item') return `＋ Checklist: ${act.text}`
  if(act.type==='concluir_item') return `${act.done?'☑ Concluir':'☐ Reabrir'}: ${act.text||'Item'}`
  return 'Ação sugerida'
}
function applyAiAction(context, act, silent){
  const norm = s => String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
  if(act.type==='adicionar_item'){
    if(!context.tasks.some(t=>norm(t.text)===norm(act.text))){
      context.tasks.push({id:uid(),text:act.text,done:false})
    }
    act.status='applied'
    if(!silent) toast(`Item adicionado: ${act.text}`)
    return true
  }
  if(act.type==='concluir_item'){
    const task=context.tasks.find(t=>t.id===act.task_id) || context.tasks.find(t=>norm(t.text)===norm(act.text))
    if(!task){ if(!silent) toast('Item não encontrado no checklist.'); return false }
    task.done=!!act.done
    act.status='applied'
    if(!silent) toast(task.done?`Concluído: ${task.text}`:`Reaberto: ${task.text}`)
    return true
  }
  if(act.type==='reagendar_atividade'){
    const ev=state.events.find(e=>e.id===act.event_id)
    if(!ev){ if(!silent) toast('Atividade não encontrada na agenda.'); return false }
    const clash=eventsFor(act.day).find(e=>e.id!==ev.id && e.start<act.end && e.end>act.start)
    if(clash){
      toast(`Conflito com ${clash.title} (${clash.start}–${clash.end}). Ajuste pela Agenda.`)
      return false
    }
    ev.day=act.day; ev.start=act.start; ev.end=act.end
    day=act.day
    act.status='applied'
    if(ev.googleEventId && window.isCalendarConnected?.() && window.updateGoogleCalendarEvent){
      void window.updateGoogleCalendarEvent(ev)
    }
    if(!silent) toast(`Reagendado: ${ev.title} (${act.start}–${act.end})`)
    return true
  }
  return false
}
function buildChatPayload(text, context, requestedDay, history){
  const now = new Date()
  return {
    message: text,
    mode: context.mode,
    context_id: context.id,
    context_name: context.name,
    skill: skills[context.mode] || null,
    selected_day: requestedDay,
    today: selectedDay(),
    now_time: clockText(now.getHours() * 60 + now.getMinutes()),
    tasks: context.tasks.map(({id, text: t, done}) => ({id, text: t, done})),
    events: eventsFor(requestedDay).map(({id = '', title, day: d, start, end, description = '', google = false}) => ({
      id, title, day: d, start, end, description, google: !!google,
    })),
    history: history
      .filter((m) => !m.streaming && !String(m.text || '').startsWith('⚠ '))
      .slice(-12)
      .map(({role, text: t}) => ({role, text: t})),
  }
}
async function askLLM(text, context, requestedDay, history){
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', ...(await window.authHeaders())},
    body: JSON.stringify(buildChatPayload(text, context, requestedDay, history)),
  })
  const data = await res.json().catch(() => ({}))
  if(!res.ok) throw new Error(data.detail || 'Falha ao consultar a IA.')
  return {
    role: 'agent',
    text: data.reply,
    ...(data.actions?.length ? {actions: data.actions} : {}),
    ...(data.proposal ? {proposal: data.proposal} : {}),
  }
}
async function askLLMStream(text, context, requestedDay, history, onDelta){
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', ...(await window.authHeaders())},
    body: JSON.stringify(buildChatPayload(text, context, requestedDay, history)),
  })
  if(!res.ok){
    const data = await res.json().catch(() => ({}))
    throw new Error(data.detail || 'Falha ao consultar a IA.')
  }
  if(!res.body) return askLLM(text, context, requestedDay, history)

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let finalReply = null

  while(true){
    const {value, done} = await reader.read()
    if(done) break
    buffer += decoder.decode(value, {stream: true})
    const chunks = buffer.split('\n\n')
    buffer = chunks.pop() || ''
    for(const raw of chunks){
      const line = raw.split('\n').find(l => l.startsWith('data: '))
      if(!line) continue
      const evt = JSON.parse(line.slice(6))
      if(evt.type === 'delta' && evt.text){
        onDelta(evt.text)
      } else if(evt.type === 'done'){
        finalReply = {
          role: 'agent',
          text: evt.reply,
          ...(evt.actions?.length ? {actions: evt.actions} : {}),
          ...(evt.proposal ? {proposal: evt.proposal} : {}),
        }
      } else if(evt.type === 'error'){
        throw new Error(evt.detail || 'Falha no streaming da IA.')
      }
    }
  }
  if(!finalReply) throw new Error('A resposta foi interrompida antes de concluir.')
  return finalReply
}
async function send(text){
  const context=current()
  const trimmed=text.trim()
  if(!trimmed) return
  if(busy.has(context.id)){toast('Aguarde a resposta atual.');return}
  const requestedState=state
  const requestedDay=day
  const priorHistory=[...chatFor(context)]
  chatFor(context).push({role:'user',text:trimmed})
  busy.add(context.id)
  update()
  let draftMsg = null
  try {
    if(window.isCalendarConnected?.()) await window.refreshCalendarDay?.(requestedDay)
    if(state!==requestedState) return
    const calendarAnswer = await answerCalendarQuestion(trimmed, requestedDay)
    if(state!==requestedState) return
    if(calendarAnswer){
      chatFor(context).push({role:'agent',text:calendarAnswer})
      window.speakAssistantReply?.(calendarAnswer)
      return
    }
    const localReply = localCommand(trimmed, context, requestedDay)
    if(localReply){
      chatFor(context).push(localReply)
      window.speakAssistantReply?.(localReply.text)
      return
    }
    draftMsg = {role:'agent', text:'', streaming:true}
    chatFor(context).push(draftMsg)
    render()
    try {
      const llmReply = await askLLMStream(trimmed, context, requestedDay, priorHistory, delta => {
        if(state!==requestedState) return
        draftMsg.text += delta
        if(current()?.id===context.id) renderChat(context, modes[state.mode])
      })
      if(state!==requestedState) return
      delete draftMsg.streaming
      Object.assign(draftMsg, llmReply)
      window.speakAssistantReply?.(llmReply.text)
    } catch (err) {
      if(state!==requestedState) return
      const errMsg = err.message || 'IA indisponível no momento.'
      toast(errMsg)
      delete draftMsg.streaming
      draftMsg.text = `⚠ ${errMsg}`
    }
  } finally {
    if(draftMsg) delete draftMsg.streaming
    busy.delete(context.id)
    if(state===requestedState) update()
  }
}
let audioCtx = null
let bellRepeatTimer = null
function playBellChime(){
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if(!Ctx) return
    audioCtx ||= new Ctx()
    if(audioCtx.state === 'suspended') void audioCtx.resume()
    const now = audioCtx.currentTime
    // Dois tons harmônicos suaves (Lá5 -> Mi6) estilo notificação futurista.
    for(const [freq, delay, dur, peak] of [[880, 0, 0.32, 0.14], [1318.5, 0.11, 0.42, 0.11]]){
      const osc = audioCtx.createOscillator()
      const gain = audioCtx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + delay)
      gain.gain.setValueAtTime(0.0001, now + delay)
      gain.gain.exponentialRampToValueAtTime(peak, now + delay + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur)
      osc.connect(gain)
      gain.connect(audioCtx.destination)
      osc.start(now + delay)
      osc.stop(now + delay + dur + 0.02)
    }
  } catch {}
}
function syncBellRepeat(active){
  if(active && !bellRepeatTimer){
    bellRepeatTimer = setInterval(() => {
      const stillPending = state.alerts.some(a => (!a.snooze || a.snooze <= Date.now()) && !a.read)
      if(!stillPending){ syncBellRepeat(false); return }
      playBellChime()
    }, 30000)
  } else if(!active && bellRepeatTimer){
    clearInterval(bellRepeatTimer)
    bellRepeatTimer = null
  }
}
function notifyBrowser(title, body){
  if(typeof Notification==='undefined' || Notification.permission!=='granted') return
  try { new Notification(title, {body}) } catch {}
}
function checkAgendaReminders(){
  const todayStr = selectedDay()
  const now = new Date()
  const nowMins = now.getHours() * 60 + now.getMinutes()
  let added = false

  // Remove lembretes automáticos antigos de dias anteriores já lidos para não acumular.
  state.alerts = state.alerts.filter(a => !a.reminderKey || !a.read || a.day === todayStr)

  for(const e of eventsFor(todayStr)){
    if(e.allDay || !e.start) continue
    const startMins = mins(e.start)
    const diff = startMins - nowMins
    if(diff < -5 || diff > 15) continue
    const reminderKey = `agenda:${e.id}:${e.day}:${e.start}`
    if(state.alerts.some(a => a.reminderKey === reminderKey)) continue
    const title = diff > 0 ? `Em ${diff} min · ${e.title}` : `Começando agora · ${e.title}`
    const text = `${e.start}–${e.end}${e.google ? ' · Google Agenda' : ''}${e.description ? ` · ${e.description}` : ''}`
    state.alerts.unshift({
      id: uid(),
      reminderKey,
      context: e.google ? null : e.context,
      day: e.day,
      title,
      text,
      read: false,
    })
    notifyBrowser(title, text)
    playBellChime()
    toast(`🔔 ${title}`)
    added = true
  }
  if(added) save()
}
function renderAlerts(){
  const pending=state.alerts.filter(a=>!a.snooze||a.snooze<=Date.now())
  const hasUnread=pending.some(a=>!a.read)
  $('unread').hidden=!hasUnread
  $('bell').classList.toggle('ringing', hasUnread)
  syncBellRepeat(hasUnread)
  const section=$('notifications')
  section.replaceChildren(node('div','heading'))
  section.firstChild.append(node('h2','','Notificações'),button('×','icon',toggleBell,'Fechar notificações'))
  for(const a of pending){
    const row=node('article')
    row.append(node('strong','',`${a.read?'':'● '}${a.title}`),node('p','',a.text))
    const actions=node('div','actions')
    actions.append(
      button('Abrir','action',()=>{
        const context=a.context ? byContext(a.context) : null
        if(context){ state.mode=context.mode; state.active[context.mode]=context.id }
        if(a.day) day=a.day
        a.read=true
        toggleBell()
        update()
        const target = a.reminderKey ? document.querySelector('.agenda') : document.querySelector('.checklist')
        target?.closest('details') && (target.closest('details').open=true)
        target?.scrollIntoView({block:'nearest'})
      }),
      button('Adiar 15 min','action',()=>{a.snooze=Date.now()+900000;a.read=false;update();toast('Alerta adiado por 15 minutos.')}),
      button('Marcar como lido','action',()=>{a.read=true;update()}))
    actions.lastChild.disabled=a.read
    row.append(actions)
    section.append(row)
  }
  if(!pending.length) section.append(node('p','','Nenhum aviso neste momento. Lembretes disparam automaticamente 15 min antes das atividades de hoje.'))
  const footer=node('div','actions')
  if(typeof Notification!=='undefined' && Notification.permission==='default'){
    footer.append(button('Ativar avisos do navegador','link',async ()=>{
      const perm=await Notification.requestPermission()
      renderAlerts()
      toast(perm==='granted'?'Avisos do navegador ativados!':'Permissão de avisos não concedida.')
    }))
  }
  if(state.alerts.some(a=>a.read)){
    footer.append(button('Limpar lidos','link',()=>{
      state.alerts=state.alerts.filter(a=>!a.read)
      update()
    }))
  }
  footer.append(button('Gerar alerta de teste','link',()=>{
    const context=current()
    state.alerts.unshift({id:uid(),context:context.id,title:'Prazo próximo · Demo',text:`${context.name}: confira o checklist antes da entrega.`,read:false})
    playBellChime()
    update()
  }))
  section.append(footer)
}
function toggleBell(){
  const section=$('notifications')
  section.hidden=!section.hidden
  $('bell').setAttribute('aria-expanded',String(!section.hidden))
  if(section.hidden) $('bell').focus()
}
function shiftDay(amount){
  const date=dateOf(day)
  date.setDate(date.getDate()+amount)
  day=dateKey(date)
  render()
}
for(const tab of document.querySelectorAll('button[data-mode]')) tab.addEventListener('click',()=>{state.mode=tab.dataset.mode;update()})
for(const add of document.querySelectorAll('[data-add]')) add.addEventListener('click',()=>{
  if(add.dataset.add==='event') editEvent()
  if(add.dataset.add==='task') editTask(current())
  if(add.dataset.add==='context') addContext()
})
$('context').addEventListener('change',event=>{state.active[state.mode]=event.target.value;update()})
$('prev').addEventListener('click',()=>shiftDay(-1))
$('next').addEventListener('click',()=>shiftDay(1))
$('today').addEventListener('click',()=>{day=selectedDay();render()})
$('date').addEventListener('change',event=>{if(event.target.value){day=event.target.value;render()}})
$('bell').addEventListener('click',toggleBell)
addEventListener('keydown',event=>{if(event.key==='Escape'&&!$('notifications').hidden&&!$('editor').open) toggleBell()})
$('chat-form').addEventListener('submit',event=>{
  event.preventDefault()
  if(busy.has(current().id)){toast('Aguarde a resposta atual.');return}
  send($('message').value)
  $('message').value=''
})
setInterval(()=>{renderClock();checkAgendaReminders();renderAlerts()},15000)
const compact=matchMedia('(max-width: 640px)')
function adapt(event){ document.querySelector('.sidebar').open=!event.matches }
compact.addEventListener('change',adapt)
adapt(compact)
checkAgendaReminders()
render()
void checkAiHealth()


